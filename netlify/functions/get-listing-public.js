// Public: one vendor's profile (public-safe fields + rating summary).
const { getDb, rowsOf, json, PUBLIC_CACHE, photoUrl } = require('../lib/common');
const { galleryFor, packagesOf } = require('../lib/listing-extras');

exports.handler = async (event) => {
  const id = parseInt((event.queryStringParameters || {}).id, 10);
  if (!id) return json(400, { error: 'Missing vendor id.' });

  try {
    const db = getDb();
    const result = await db.sql`
      SELECT l.id, l.business_name, l.category, l.city, l.price, l.description, l.portfolio, l.packages,
             l.whatsapp, l.instagram, (l.photo_data_url IS NOT NULL AND l.photo_data_url <> '') AS has_photo, l.updated_at, l.created_at,
             (l.membership = 'founding' AND (l.membership_until IS NULL OR l.membership_until > NOW())) AS is_founding,
             (l.paid_until IS NOT NULL AND l.paid_until > NOW()::timestamp - INTERVAL '7 days') AS is_live,
             (SELECT ROUND(AVG(rating)::numeric, 1) FROM reviews WHERE vendor_id = l.id AND status = 'approved' AND NOT COALESCE(dispute_hidden, FALSE) AND COALESCE(review_type, 'vendor') = 'vendor') AS avg_rating,
             (SELECT COUNT(*)::int FROM reviews WHERE vendor_id = l.id AND status = 'approved' AND NOT COALESCE(dispute_hidden, FALSE) AND COALESCE(review_type, 'vendor') = 'vendor') AS review_count,
             (SELECT COUNT(*)::int FROM reviews WHERE vendor_id = l.id AND status = 'approved' AND NOT COALESCE(dispute_hidden, FALSE) AND COALESCE(review_type, 'vendor') = 'vendor'
                AND verification IN ('confirmed', 'invited', 'client_match', 'verified')) AS verified_count
      FROM listings l
      WHERE l.id = ${id} AND COALESCE(l.status, 'active') = 'active'
    `;
    const rows = rowsOf(result);
    if (rows.length === 0) return json(404, { error: 'This vendor could not be found.' });
    const listing = rows[0];
    listing.avg_rating = listing.avg_rating === null ? 0 : Number(listing.avg_rating);
    listing.review_count = Number(listing.review_count || 0);
    listing.is_founding = !!listing.is_founding;
    listing.is_live = !!listing.is_live;
    // A paused listing keeps its reviews public, but not its contact buttons.
    if (!listing.is_live) { listing.whatsapp = null; listing.instagram = null; listing.portfolio = null; }
    listing.photo_url = photoUrl(listing);
    listing.packages = packagesOf(listing.packages);
    listing.verified_count = Number(listing.verified_count || 0);
    listing.gallery = (await galleryFor(db, listing.id)).map(g => g.url);
    delete listing.has_photo; delete listing.updated_at;
    return json(200, { listing }, PUBLIC_CACHE);
  } catch (err) {
    console.error('get-listing-public error:', err);
    return json(500, { error: 'Something went wrong loading this vendor.' });
  }
};
