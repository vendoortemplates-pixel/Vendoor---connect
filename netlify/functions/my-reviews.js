// Vendor (logged in): reviews of their own listings.
//   reviews  = published reviews, with the full event details so the vendor
//              knows exactly which booking each one is about
//   waiting  = new reviews that need the vendor to confirm the event or
//              follow up with the client (vendors can't hide a review)
//   invites  = review links the vendor has sent to clients
const { getDb, rowsOf, json, currentUser, VERIFIED_STATES } = require('../lib/common');

exports.handler = async (event, context) => {
  const user = currentUser(context);
  if (!user) return json(401, { error: 'Please log in again.' });
  try {
    const db = getDb();
    const reviews = rowsOf(await db.sql`
      SELECT r.id, r.vendor_id, r.vendor_name, r.reviewer_name, r.rating, r.review_text, r.event_type,
             r.event_date, r.event_area, r.service_provided, r.verification,
             r.vendor_reply, r.vendor_reply_at, r.disputed_at, r.dispute_resolved_at, r.dispute_outcome, r.dispute_hidden,
             COALESCE(r.published_at, r.created_at) AS published_at, r.created_at
      FROM reviews r JOIN listings l ON l.id = r.vendor_id
      WHERE l.vendor_id = ${user.sub} AND r.status = 'approved' AND COALESCE(review_type, 'vendor') = 'vendor'
      ORDER BY r.created_at DESC
    `);
    const waiting = rowsOf(await db.sql`
      SELECT r.id, r.vendor_id, r.vendor_name, r.reviewer_name, r.rating, r.review_text, r.event_type,
             r.event_date, r.event_area, r.service_provided, r.verification, r.vendor_asked_at,
             r.vendor_responded_at, r.vendor_response_note, r.status, r.created_at
      FROM reviews r JOIN listings l ON l.id = r.vendor_id
      WHERE l.vendor_id = ${user.sub} AND r.status IN ('pending', 'approved') AND COALESCE(review_type, 'vendor') = 'vendor'
        AND r.verification IN ('awaiting_vendor', 'follow_up')
      ORDER BY r.created_at DESC
    `);
    const invites = rowsOf(await db.sql`
      SELECT i.id, i.listing_id, i.client_name, i.event_type, i.event_date, i.event_area, i.service_provided,
             i.created_at, i.used_at
      FROM review_invites i JOIN listings l ON l.id = i.listing_id
      WHERE l.vendor_id = ${user.sub}
      ORDER BY i.created_at DESC
      LIMIT 50
    `);
    reviews.forEach(r => { r.verified = VERIFIED_STATES.indexOf(r.verification) !== -1; });
    return json(200, { reviews, waiting, invites });
  } catch (err) {
    console.error('my-reviews error:', err);
    return json(500, { error: 'Something went wrong loading your reviews.' });
  }
};
