// Review links for one client and one event. Reviews from these links arrive
// already verified, because the vendor (or we) created them for a real booking.
//   GET  ?code=TOKEN               public: the event details to show on the form
//   POST { listingId, clientName, clientEmail, eventType, eventDate, eventArea, serviceProvided }
//        vendor (logged in): a link for a client of one of their listings
//   POST { platform: true, ... }   owner only: a link to review Vendoor Connect
const { getDb, rowsOf, json, parseBody, currentUser, isAdmin, clean, newToken } = require('../lib/common');
const { sendReviewInvite } = require('../lib/email');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

exports.handler = async (event, context) => {
  try {
    const db = getDb();
    if (event.httpMethod === 'GET') {
      const code = clean((event.queryStringParameters || {}).code, 80);
      if (!code) return json(400, { error: 'Missing link.' });
      const i = rowsOf(await db.sql`
        SELECT i.review_type, i.listing_id, i.client_name, i.event_type, i.event_date, i.event_area,
               i.service_provided, i.used_at, l.business_name
        FROM review_invites i LEFT JOIN listings l ON l.id = i.listing_id
        WHERE i.token = ${code}
      `)[0];
      if (!i) return json(404, { error: 'This review link is not valid. Please check the link in your email.' });
      if (i.used_at) return json(409, { error: 'This review link has already been used. Thank you for your review!' });
      return json(200, { invite: {
        reviewType: i.review_type, listingId: i.listing_id, vendorName: i.review_type === 'platform' ? 'Vendoor Connect' : i.business_name,
        clientName: i.client_name, eventType: i.event_type, eventDate: i.event_date, eventArea: i.event_area,
        serviceProvided: i.service_provided
      } });
    }
    if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });

    const user = currentUser(context);
    if (!user) return json(401, { error: 'Please log in again.' });
    const data = parseBody(event);
    if (!data) return json(400, { error: 'Invalid request.' });
    const platform = !!data.platform;
    const clientName = clean(data.clientName, 80);
    const clientEmail = clean(data.clientEmail, 160).toLowerCase();
    const eventType = clean(data.eventType, 60);
    const eventDate = clean(data.eventDate, 40);
    const eventArea = clean(data.eventArea, 80) || null;
    const service = clean(data.serviceProvided, 120) || null;
    if (!clientName || !EMAIL_RE.test(clientEmail)) return json(400, { error: 'Add the client\'s name and a valid email address.' });
    if (!eventType || !eventDate) return json(400, { error: 'Add the type of event and when it was.' });

    let listing = null;
    if (platform) {
      if (!isAdmin(user)) return json(403, { error: 'Only the site owner can send these links.' });
    } else {
      const listingId = parseInt(data.listingId, 10);
      listing = rowsOf(await db.sql`SELECT id, business_name FROM listings WHERE id = ${listingId} AND vendor_id = ${user.sub}`)[0];
      if (!listing) return json(403, { error: 'Choose one of your own listings.' });
      // Fair use: no more than 30 links a day per vendor account.
      const n = rowsOf(await db.sql`
        SELECT COUNT(*)::int AS n FROM review_invites WHERE created_by = ${user.sub} AND created_at > NOW() - INTERVAL '1 day'
      `)[0];
      if (n && Number(n.n) >= 30) return json(429, { error: 'You have sent 30 review links today. Please try again tomorrow.' });
      const same = rowsOf(await db.sql`
        SELECT id FROM review_invites WHERE listing_id = ${listing.id} AND client_email = ${clientEmail}
          AND COALESCE(event_date, '') = ${eventDate} AND used_at IS NULL
      `)[0];
      if (same) return json(409, { error: 'You have already sent this client a link for this event.' });
    }

    const invite = rowsOf(await db.sql`
      INSERT INTO review_invites (token, review_type, listing_id, client_name, client_email, event_type, event_date,
                                  event_area, service_provided, created_by)
      VALUES (${newToken()}, ${platform ? 'platform' : 'vendor'}, ${listing ? listing.id : null}, ${clientName}, ${clientEmail},
              ${eventType}, ${eventDate}, ${eventArea}, ${service}, ${user.sub})
      RETURNING *
    `)[0];
    const out = await sendReviewInvite(invite, platform ? 'Vendoor Connect' : listing.business_name).catch(() => ({ ok: false }));
    return json(200, { ok: true, emailed: !!(out && out.ok), link: 'https://vendoorconnect.com/reviews.html?code=' + invite.token + '#write' });
  } catch (err) {
    console.error('review-invite error:', err);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
};
