// Public: the reviewer confirms their email from the link we sent.
//   GET  ?token=...   what the link is for (so the page can show it), changes nothing
//   POST { token }    confirms: live now, or held for the owner if the automatic checks flagged it
// The page asks for a click before POSTing, so email link scanners can't publish a review.
const { getDb, rowsOf, json, parseBody, clean } = require('../lib/common');
const { finishConfirmedReview } = require('../lib/review-publish');

exports.handler = async (event) => {
  const token = clean(event.httpMethod === 'POST' ? (parseBody(event) || {}).token : (event.queryStringParameters || {}).token, 80);
  if (!token) return json(400, { error: 'This confirm link is not complete. Please open the link from your email again.' });
  try {
    const db = getDb();
    const r = rowsOf(await db.sql`SELECT * FROM reviews WHERE email_token = ${token}`)[0];
    if (!r) return json(404, { error: 'We couldn\'t find this review. The link may be old, or the review was removed.' });
    const about = r.review_type === 'platform' ? 'Vendoor Connect' : r.vendor_name;
    const link = r.review_type === 'platform' ? '/reviews.html?about=vendoorconnect' : (r.vendor_id ? '/vendor-profile.html?id=' + r.vendor_id : '/reviews.html');
    if (event.httpMethod === 'GET') {
      return json(200, { about, status: r.status, rating: r.rating, reviewerName: r.reviewer_name, link });
    }
    if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
    if (r.status !== 'awaiting_email') return json(200, { ok: true, status: r.status, about, link, already: true });
    const out = await finishConfirmedReview(db, r);
    return json(200, { ok: true, status: out.status, about, link });
  } catch (err) {
    console.error('review-email-confirm error:', err);
    return json(500, { error: 'Something went wrong. Please try the link again.' });
  }
};
