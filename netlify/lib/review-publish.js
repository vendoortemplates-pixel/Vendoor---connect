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

async function finishConfirmedReview(db, r, from) {
  from = from || 'awaiting_email';
  // A vendor who isn't listed yet: keep it safe until they join.
  if (from === 'awaiting_email' && r.review_type !== 'platform' && !r.vendor_id) {
    const held = rowsOf(await db.sql`
      UPDATE reviews SET status = 'held_unlisted', held_at = NOW(), email_confirmed_at = COALESCE(email_confirmed_at, NOW())
      WHERE id = ${r.id} AND status = 'awaiting_email' RETURNING *
    `)[0];
    if (!held) return { status: r.status };
    await Promise.all([
      sendReviewerEmail('held', held).catch(e => console.error('review held email', e)),
      notifyOwner('New vendor to invite: ' + r.vendor_name + ' (a client review is waiting)', [
        r.reviewer_name + ' (' + r.reviewer_email + (r.reviewer_phone ? ', ' + r.reviewer_phone : '') + ') reviewed ' + r.vendor_name + ', who isn\'t listed on Vendoor Connect yet.',
        'Vendor contact they gave: ' + (r.unlisted_contact || 'none') + (r.vendor_category ? '. What they do: ' + r.vendor_category : ''),
        'Event: ' + (eventLine(r) || 'not given') + (r.service_provided ? '. Service: ' + r.service_provided : ''),
        'Rating: ' + r.rating + ' out of 5',
        'The review is saved and goes live automatically when this vendor lists. Invite them to join for free. If they list under a different name, link the review on the admin page (Waiting for vendor).'
      ], r.reviewer_email).catch(() => {})
    ]);
    return { status: 'held_unlisted' };
  }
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
      WHERE id = ${r.id} AND status = ${from} RETURNING *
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
    WHERE id = ${r.id} AND status = ${from} RETURNING *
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

// A held review now has its vendor: attach it, then publish the normal way
// (live, or held for the owner if the automatic checks flagged it).
async function linkHeldReview(db, reviewId, listing) {
  const r = rowsOf(await db.sql`
    UPDATE reviews SET vendor_id = ${listing.id}, vendor_name = ${listing.business_name}, vendor_category = ${listing.category}
    WHERE id = ${reviewId} AND status = 'held_unlisted' RETURNING *
  `)[0];
  if (!r) return null;
  return finishConfirmedReview(db, r, 'held_unlisted');
}

function norm(s) { return String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, ''); }
function handle(s) {
  const t = String(s || '').toLowerCase();
  const m = t.match(/instagram\.com\/([a-z0-9._]{3,})/) || t.match(/@([a-z0-9._]{3,})/);
  return m ? m[1].replace(/\.$/, '') : '';
}
function phone(s) { const d = String(s || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; }

// Links held reviews to listings with the same business name, Instagram or
// WhatsApp number. Close-but-not-exact names are left for the owner to link.
async function matchHeldReviews(db, listingId) {
  const held = rowsOf(await db.sql`SELECT id, vendor_name, unlisted_contact FROM reviews WHERE status = 'held_unlisted'`);
  if (!held.length) return 0;
  const listings = rowsOf(await db.sql`
    SELECT id, business_name, category, instagram, whatsapp FROM listings
    WHERE COALESCE(status, 'active') = 'active' AND (${listingId || 0} = 0 OR id = ${listingId || 0})
  `);
  let linked = 0;
  for (const h of held) {
    const n = norm(h.vendor_name), ig = handle(h.unlisted_contact), ph = phone(h.unlisted_contact);
    const hit = listings.find(l =>
      (n && n === norm(l.business_name)) ||
      (ig && l.instagram && ig === String(l.instagram).toLowerCase().replace(/^@/, '')) ||
      (ph && phone(l.whatsapp) === ph));
    if (hit && await linkHeldReview(db, h.id, hit)) linked++;
  }
  return linked;
}

module.exports = { finishConfirmedReview, announcePublished, linkHeldReview, matchHeldReviews };
