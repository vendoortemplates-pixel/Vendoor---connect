// Public: vendor directory. Optional ?category=, ?q= (name/description/city),
// ?city=, ?max_price=, ?verified=1 (at least one Verified client review),
// ?sort=newest|rating. Founding members are listed first (priority
// placement); is_featured marks paid Sponsored placements. Never exposes vendor_email / vendor_id.
const { getDb, rowsOf, json, clean, PUBLIC_CACHE, photoUrl } = require('../lib/common');

exports.handler = async (event) => {
  const p = event.queryStringParameters || {};
  const category = clean(p.category, 40);
  const q = clean(p.q, 80);
  const city = clean(p.city, 80);
  const like = '%' + q + '%';
  const cityLike = '%' + city + '%';
  const byRating = p.sort === 'rating';
  const maxPrice = Number(p.max_price) > 0 ? Number(p.max_price) : 0;
  const verifiedOnly = p.verified === '1';

  try {
    const db = getDb();
    const result = await db.sql`
      SELECT l.id, l.business_name, l.category, l.city, l.price, l.description, l.portfolio,
             l.instagram, (l.photo_data_url IS NOT NULL AND l.photo_data_url <> '') AS has_photo, l.updated_at, l.created_at,
             (l.membership = 'founding' AND (l.membership_until IS NULL OR l.membership_until > NOW())) AS is_founding,
             false AS is_featured,
             COALESCE(r.avg_rating, 0) AS avg_rating, COALESCE(r.review_count, 0) AS review_count, COALESCE(r.verified_count, 0) AS verified_count
      FROM listings l
      LEFT JOIN (
        SELECT vendor_id, ROUND(AVG(rating)::numeric, 1) AS avg_rating, COUNT(*)::int AS review_count,
               COUNT(*) FILTER (WHERE verification IN ('confirmed', 'invited', 'client_match', 'verified'))::int AS verified_count
        FROM reviews WHERE status = 'approved' AND NOT COALESCE(dispute_hidden, FALSE) AND COALESCE(review_type, 'vendor') = 'vendor' AND vendor_id IS NOT NULL GROUP BY vendor_id
      ) r ON r.vendor_id = l.id
      WHERE COALESCE(l.status, 'active') = 'active'
        AND l.paid_until IS NOT NULL AND l.paid_until > NOW()::timestamp - INTERVAL '7 days'
        AND (${category} = '' OR l.category = ${category})
        AND (${city} = '' OR l.city ILIKE ${cityLike})
        AND (${maxPrice} = 0 OR l.price <= ${maxPrice})
        AND (${verifiedOnly} = FALSE OR COALESCE(r.verified_count, 0) > 0)
        AND (${q} = '' OR l.business_name ILIKE ${like} OR l.description ILIKE ${like} OR l.city ILIKE ${like})
      ORDER BY (l.membership = 'founding' AND (l.membership_until IS NULL OR l.membership_until > NOW())) DESC NULLS LAST, l.created_at DESC
      LIMIT 1000
    `;
    let listings = rowsOf(result).map(l => Object.assign(l, { photo_url: photoUrl(l), has_photo: undefined, updated_at: undefined, avg_rating: Number(l.avg_rating), review_count: Number(l.review_count), verified_count: Number(l.verified_count), is_founding: !!l.is_founding, is_featured: !!l.is_featured }));
    if (byRating) {
      listings.sort((a, b) => (b.is_founding - a.is_founding) || (b.avg_rating - a.avg_rating) || (b.review_count - a.review_count));
    }
    return json(200, { listings }, PUBLIC_CACHE);
  } catch (err) {
    console.error('list-listings error:', err);
    return json(500, { error: 'Something went wrong loading vendors.' });
  }
};
