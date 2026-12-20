// Public: APPROVED reviews only. ?vendor_id=123 for one vendor; ?limit=6 for
// the homepage; ?type=platform for reviews of Vendoor Connect itself. Reviewer emails and IP hashes are never returned.
const { getDb, rowsOf, json, PUBLIC_CACHE, VERIFIED_STATES } = require('../lib/common');

exports.handler = async (event) => {
  const p = event.queryStringParameters || {};
  const vendorId = parseInt(p.vendor_id, 10) || 0;
  const limit = Math.min(Math.max(parseInt(p.limit, 10) || 200, 1), 200);
  const type = p.type === 'platform' ? 'platform' : 'vendor';

  try {
    const db = getDb();
    const result = await db.sql`
      SELECT id, vendor_name, vendor_category, vendor_id, reviewer_name, rating, review_text,
             event_type, event_date, event_area, verification, vendor_reply, vendor_reply_at, review_type, COALESCE(published_at, created_at) AS created_at
      FROM reviews
      WHERE status = 'approved' AND NOT COALESCE(dispute_hidden, FALSE) AND COALESCE(review_type, 'vendor') = ${type}
        AND (${vendorId} = 0 OR vendor_id = ${vendorId})
      ORDER BY COALESCE(published_at, created_at) DESC
      LIMIT ${limit}
    `;
    // The verification state becomes a simple yes/no; nothing private is returned.
    const reviews = rowsOf(result).map(r => {
      const verified = VERIFIED_STATES.indexOf(r.verification) !== -1;
      delete r.verification;
      return Object.assign(r, { verified });
    });
    const summary = reviews.length
      ? { count: reviews.length, average: Math.round(reviews.reduce((a, r) => a + Number(r.rating), 0) / reviews.length * 10) / 10 }
      : { count: 0, average: 0 };
    return json(200, { reviews, summary }, PUBLIC_CACHE);
  } catch (err) {
    console.error('get-reviews error:', err);
    return json(500, { error: 'Something went wrong loading reviews.' });
  }
};
