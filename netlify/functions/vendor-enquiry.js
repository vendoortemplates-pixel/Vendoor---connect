// Public: the "Reach out to this vendor" form on a vendor's profile.
//   POST { listingId, name, email, phone, eventType, eventDate, guests, message, website(honeypot) }
// Emailed to the vendor (Reply goes straight to the client), with a copy to the
// client and a short note to the owner. Saved in messages (kind 'vendor-enquiry')
// so we can see which vendors get enquiries, and so a later review from this
// client can be matched to a real conversation.
const { getDb, rowsOf, json, parseBody, clean, ipHash, normalizePhone } = require('../lib/common');
const { notifyOwner, sendVendorEnquiry } = require('../lib/email');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  const data = parseBody(event);
  if (!data) return json(400, { error: 'Invalid request.' });
  if (data.website) return json(200, { ok: true });
  const listingId = parseInt(data.listingId, 10);
  const e = {
    name: clean(data.name, 100), email: clean(data.email, 160).toLowerCase(),
    phone: (normalizePhone && normalizePhone(data.phone)) || clean(data.phone, 40),
    eventType: clean(data.eventType, 60), eventDate: clean(data.eventDate, 40), guests: clean(data.guests, 20),
    message: clean(data.message, 2000)
  };
  if (!listingId) return json(400, { error: 'Missing vendor.' });
  if (!e.name || !EMAIL_RE.test(e.email)) return json(400, { error: 'Please add your name and a valid email address.' });
  if (e.message.length < 10) return json(400, { error: 'Tell the vendor a little about what you need.' });

  try {
    const db = getDb();
    const l = rowsOf(await db.sql`
      SELECT id, business_name, vendor_email FROM listings
      WHERE id = ${listingId} AND COALESCE(status, 'active') = 'active'
        AND paid_until IS NOT NULL AND paid_until > NOW()::timestamp - INTERVAL '7 days'
    `)[0];
    if (!l) return json(404, { error: 'This vendor isn\'t taking enquiries through Vendoor Connect right now.' });
    const ip = ipHash(event);
    const recent = rowsOf(await db.sql`SELECT COUNT(*)::int AS n FROM messages WHERE ip_hash = ${ip} AND created_at > NOW() - INTERVAL '1 day'`)[0];
    if (recent && Number(recent.n) >= 10) return json(429, { error: 'You have sent several enquiries today. Please try again tomorrow.' });
    const details = [['Event', e.eventType], ['Date', e.eventDate], ['Guests', e.guests]].filter(x => x[1]).map(x => x[0] + ': ' + x[1]).join('\n');
    await db.sql`
      INSERT INTO messages (kind, name, email, phone, subject, details, message, ip_hash, listing_id)
      VALUES ('vendor-enquiry', ${e.name}, ${e.email}, ${e.phone || null}, ${l.business_name}, ${details || null}, ${e.message}, ${ip}, ${l.id})
    `;
    await db.sql`
      INSERT INTO listing_stats (listing_id, day, kind, count) VALUES (${l.id}, CURRENT_DATE, 'enquiry', 1)
      ON CONFLICT (listing_id, day, kind) DO UPDATE SET count = listing_stats.count + 1
    `.catch(() => {});
    const out = await sendVendorEnquiry(l, e).catch(() => ({ ok: false }));
    await notifyOwner('Enquiry for ' + l.business_name, [
      e.name + ' (' + e.email + (e.phone ? ', ' + e.phone : '') + ') sent ' + l.business_name + ' an enquiry through their profile.',
      details.replace(/\n/g, '. '), 'Message: ' + e.message,
      out && out.ok ? 'Emailed to the vendor, with a copy to the client.' : 'The email to the vendor did not send. Please forward this to them.'
    ].filter(Boolean), e.email).catch(() => {});
    return json(200, { ok: true });
  } catch (err) {
    console.error('vendor-enquiry error:', err);
    return json(500, { error: 'Your message could not be sent. Please try WhatsApp instead.' });
  }
};
