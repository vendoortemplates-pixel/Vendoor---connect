// What happens once a review's email is confirmed (or it came from a review
// link sent to that same email):
//   no flags  -> live straight away, reviewer and vendor are emailed, owner gets an FYI
//   flagged   -> waits on the admin page (status 'pending'), reviewer is told it's being checked
const { rowsOf } = require('./common');
const { notifyOwner, sendReviewerEmail, sendVendorConfirmRequest, sendVendorNewReviewEmail, eventLine } = require('./email');
const { flagText } = require('./review-checks');

async function vendorEmailFor(db, r) {
  if (r.review_type === 'platform' || !r.vendor_id) return null;
  const l = rowsOf(await db.sql`SELECT vendor_email FROM listings WHERE id = ${r.vendor_id}`)[0];
  return l ? l.vendor_email : null;
}

// Emails sent the first time a review goes live (used by the admin's approve too).
async function announcePublished(db, r) {
  const first = rowsOf(await db.sql`
    UPDATE reviews SET published_email_at = NOW() WHERE id = ${r.id} AND published_email_at IS NULL RETURNING *
  `)[0];
  if (!first) return { emailed: false };
  const out = await sendReviewerEmail('published', first).catch(() => ({ ok: false }));
  if (!out || !out.ok) await db.sql`UPDATE reviews SET published_email_at = NULL WHERE id = ${r.id}`;
  const vendorEmail = await vendorEmailFor(db, first);
  if (vendorEmail) {
    if (first.verification === 'awaiting_vendor') {
      await db.sql`UPDATE reviews SET vendor_asked_at = NOW() WHERE id = ${r.id}`;
      await sendVendorConfirmRequest(vendorEmail, first).catch(e => console.error('vendor confirm email', e));
    } else {
      await sendVendorNewReviewEmail(vendorEmail, first).catch(() => {});
    }
  }
  return { emailed: !!(out && out.ok) };
}

async function finishConfirmedReview(db, r) {
  const flags = String(r.auto_flags || '').split(',').filter(Boolean);
  const who = r.reviewer_name + ' (' + r.reviewer_email + (r.reviewer_phone ? ', ' + r.reviewer_phone : '') + ')';
  const facts = [
    'Event: ' + (eventLine(r) || 'not given') + (r.service_provided ? '. Service: ' + r.service_provided : ''),
    'Rating: ' + r.rating + ' out of 5',
    'Review: ' + r.review_text
  ];
  if (flags.length) {
    const held = rowsOf(await db.sql`
      UPDATE reviews SET status = 'pending', email_confirmed_at = COALESCE(email_confirmed_at, NOW())
      WHERE id = ${r.id} AND status = 'awaiting_email' RETURNING *
    `)[0];
    if (!held) return { status: r.status };
    await Promise.all([
      sendReviewerEmail('checking', held).catch(e => console.error('review checking email', e)),
      notifyOwner('Review held for checks: ' + r.vendor_name + ' (' + r.rating + ' stars)', [
        who + ' reviewed ' + r.vendor_name + '. Their email is confirmed.',
        'Held because: ' + flagText(r.auto_flags).join('; ') + '.'
      ].concat(facts, ['Approve it or reject it on the admin page (Held for checks).']), r.reviewer_email).catch(() => {})
    ]);
    return { status: 'pending' };
  }
  const live = rowsOf(await db.sql`
    UPDATE reviews SET status = 'approved', published_at = NOW(), email_confirmed_at = COALESCE(email_confirmed_at, NOW())
    WHERE id = ${r.id} AND status = 'awaiting_email' RETURNING *
  `)[0];
  if (!live) return { status: r.status };
  await announcePublished(db, live);
  await notifyOwner('New review live: ' + r.vendor_name + ' (' + r.rating + ' stars)', [
    who + ' reviewed ' + r.vendor_name + (r.review_type === 'platform' ? ' (our platform)' : '') + '. It passed the automatic checks and is now live.'
  ].concat(facts, [
    r.verification === 'awaiting_vendor' ? 'We have asked the vendor to confirm the event. The Verified client badge appears once they do, or once you mark it verified.' : 'Verified client: yes.',
    'You can unpublish it from the admin page (Published) at any time.'
  ]), r.reviewer_email).catch(() => {});
  return { status: 'approved' };
}

module.exports = { finishConfirmedReview, announcePublished };
