// Vendor (logged in): their own listings, with rating summary.
const { getDb, rowsOf, json, currentUser } = require('../lib/common');
const { stateOf, PLAN } = require('../lib/listing-plan');
const { galleryFor, packagesOf } = require('../lib/listing-extras');

exports.handler = async (event, context) => {
  const user = currentUser(context);
  if (!user) return json(401, { error: 'Please log in again.' });
  try {
    const db = getDb();
    const result = await db.sql`
      SELECT l.*,
        (SELECT ROUND(AVG(rating)::numeric, 1) FROM reviews WHERE vendor_id = l.id AND status = 'approved' AND COALESCE(review_type, 'vendor') = 'vendor') AS avg_rating,
        (SELECT COUNT(*)::int FROM reviews WHERE vendor_id = l.id AND status = 'approved' AND COALESCE(review_type, 'vendor') = 'vendor') AS review_count,
        (SELECT COUNT(*)::int FROM reviews WHERE vendor_id = l.id AND status = 'pending') AS pending_count,
        (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind = 'view' AND day > CURRENT_DATE - 30) AS views_30d,
        (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind = 'whatsapp' AND day > CURRENT_DATE - 30) AS whatsapp_30d,
        (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind = 'instagram' AND day > CURRENT_DATE - 30) AS instagram_30d,
        (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind = 'website' AND day > CURRENT_DATE - 30) AS website_30d,
        (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind = 'enquiry' AND day > CURRENT_DATE - 30) AS enquiry_30d,
        (SELECT COUNT(*)::int FROM package_orders o WHERE o.listing_id = l.id) AS payments
      FROM listings l WHERE l.vendor_id = ${user.sub} ORDER BY l.created_at DESC
    `;
    const listings = rowsOf(result).map(l => Object.assign(l, { plan: stateOf(l, Number(l.payments) > 0), packages: packagesOf(l.packages) }));
    for (const l of listings) l.gallery = await galleryFor(db, l.id);
    return json(200, { listings, planRules: PLAN });
  } catch (err) {
    console.error('my-listings error:', err);
    return json(500, { error: 'Something went wrong loading your listings.' });
  }
};
