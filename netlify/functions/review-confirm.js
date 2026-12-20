// Vendor (logged in): respond to a new review of their business.
//   POST { reviewId, action: 'confirm' }                  "Yes, this was our event"
//   POST { reviewId, action: 'follow-up', note }          talk to the client first
// Works on live reviews too: confirming adds the Verified client badge.
// Vendors can never hide or delete a review. A follow-up sends the vendor's
// message to the client (the client's contact details stay private).
const { getDb, rowsOf, json, parseBody, currentUser, clean } = require('../lib/common');
const { notifyOwner, sendClientFollowUp, eventLine } = require('../lib/email');

exports.handler = async (event, context) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  const user = currentUser(context);
  if (!user) return json(401, { error: 'Please log in again.' });
  const data = parseBody(event);
  if (!data) return json(400, { error: 'Invalid request.' });
  const reviewId = parseInt(data.reviewId, 10);
  const action = data.action === 'confirm' ? 'confirm' : (data.action === 'follow-up' ? 'follow-up' : null);
  const note = clean(data.note, 1500);
  if (!reviewId || !action) return json(400, { error: 'Missing review.' });
  if (action === 'follow-up' && note.length < 10) {
    return json(400, { error: 'Write a short message to the client (at least 10 characters).' });
  }

  try {
    const db = getDb();
    const r = rowsOf(await db.sql`
      SELECT r.*, l.vendor_email, l.whatsapp FROM reviews r JOIN listings l ON l.id = r.vendor_id
      WHERE r.id = ${reviewId} AND l.vendor_id = ${user.sub} AND r.status IN ('pending', 'approved')
        AND r.verification IN ('awaiting_vendor', 'follow_up')
    `)[0];
    if (!r) return json(403, { error: 'This review has already been handled, or it isn\'t for your business.' });

    if (action === 'confirm') {
      await db.sql`
        UPDATE reviews SET verification = 'confirmed', verified_at = NOW(), vendor_responded_at = NOW()
        WHERE id = ${reviewId}
      `;
      await notifyOwner('Event confirmed: review of ' + r.vendor_name, [
        r.vendor_name + ' confirmed that ' + r.reviewer_name + ' was their client.',
        'Event: ' + (eventLine(r) || 'not given'),
        'Rating: ' + r.rating + ' out of 5',
        r.status === 'approved' ? 'The review is live and now shows the Verified client badge.' : 'The review is still waiting on the admin page because the automatic checks flagged it.'
      ]).catch(() => {});
      return json(200, { ok: true, verification: 'confirmed', live: r.status === 'approved' });
    }

    await db.sql`
      UPDATE reviews SET verification = 'follow_up', vendor_responded_at = NOW(), vendor_response_note = ${note}
      WHERE id = ${reviewId}
    `;
    await Promise.all([
      sendClientFollowUp(r, r, note).catch(e => console.error('client follow-up email', e)),
      notifyOwner('Vendor follow-up: review of ' + r.vendor_name, [
        r.vendor_name + ' asked to follow up with ' + r.reviewer_name + ' (' + r.reviewer_email + (r.reviewer_phone ? ', ' + r.reviewer_phone : '') + ') about their review.',
        'Event: ' + (eventLine(r) || 'not given'),
        'Rating: ' + r.rating + ' out of 5. Review: ' + r.review_text,
        'Vendor\'s message: ' + note,
        'We have emailed the vendor\'s message to the client. ' + (r.status === 'approved' ? 'The review stays live. If the vendor says this was never their client, they can dispute it.' : 'The review is waiting on the admin page.')
      ], r.vendor_email).catch(() => {})
    ]);
    return json(200, { ok: true, verification: 'follow_up', live: r.status === 'approved' });
  } catch (err) {
    console.error('review-confirm error:', err);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
};
