// Vendor (logged in): dispute a published review of their business, once,
// within 12 months of it going live, for one of three reasons:
//   not_client     the reviewer was never their client
//   not_eligible   the event doesn't qualify (e.g. only a consultation or tasting)
//   breaks_policy  the content breaks the review policy (abuse, private details, proven false)
// The review stays visible unless the owner chooses to hide it during the check.
// The reviewer is told it's being checked, but never sees the vendor's reasons.
const { getDb, rowsOf, json, parseBody, currentUser, clean } = require('../lib/common');
const { notifyOwner, sendReviewerEmail, sendVendorDisputeEmail, eventLine } = require('../lib/email');

const REASONS = {
  not_client: 'This person was never our client',
  not_eligible: 'The event doesn\'t qualify (for example, only a consultation, tasting or enquiry)',
  breaks_policy: 'The review breaks the review policy (abuse, private details, or proven false)'
};

exports.handler = async (event, context) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  const user = currentUser(context);
  if (!user) return json(401, { error: 'Please log in again.' });
  const data = parseBody(event);
  if (!data) return json(400, { error: 'Invalid request.' });
  const reviewId = parseInt(data.reviewId, 10);
  const code = REASONS[data.reasonCode] ? data.reasonCode : null;
  const details = clean(data.details || data.reason, 1500);
  if (!reviewId) return json(400, { error: 'Missing review.' });
  if (!code) return json(400, { error: 'Choose the reason for your dispute.' });
  if (details.length < 20) return json(400, { error: 'Please explain what happened in a few sentences (at least 20 characters).' });

  try {
    const db = getDb();
    const r = rowsOf(await db.sql`
      SELECT r.*, l.business_name, l.vendor_email FROM reviews r JOIN listings l ON l.id = r.vendor_id
      WHERE r.id = ${reviewId} AND l.vendor_id = ${user.sub} AND r.status = 'approved'
    `)[0];
    if (!r) return json(403, { error: 'You can only dispute published reviews of your own business.' });
    if (r.disputed_at) return json(409, { error: 'You have already disputed this review. Each review can be disputed once.' });
    const live = new Date(r.published_at || r.created_at).getTime();
    if (Date.now() - live > 365 * 86400000) return json(409, { error: 'Reviews can only be disputed within 12 months of going live.' });

    const saved = rowsOf(await db.sql`
      UPDATE reviews SET dispute_reason_code = ${code}, dispute_reason = ${details}, disputed_at = NOW(),
                         dispute_resolved_at = NULL, dispute_outcome = NULL
      WHERE id = ${reviewId} AND disputed_at IS NULL RETURNING *
    `)[0];
    if (!saved) return json(409, { error: 'You have already disputed this review.' });
    await Promise.all([
      sendReviewerEmail('disputed', saved).catch(e => console.error('dispute reviewer email', e)),
      sendVendorDisputeEmail(r.vendor_email, saved, 'received').catch(() => {}),
      notifyOwner('Review disputed: ' + r.business_name, [
        r.business_name + ' disputed the review by ' + r.reviewer_name + ' (' + r.rating + ' stars).',
        'Reason: ' + REASONS[code],
        'Details: ' + details,
        'Event: ' + (eventLine(r) || 'not given'),
        'Review: ' + r.review_text,
        'The review is still live. On the admin page (Disputes) you can hide it during the check, ask both sides for proof (10 days), then keep or remove it.'
      ], r.vendor_email).catch(() => {})
    ]);
    return json(200, { ok: true });
  } catch (err) {
    console.error('review-dispute error:', err);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
};
module.exports.REASONS = REASONS;
