// "Email me when new vendors join".
//   POST { email, name?, source? }   subscribe (also used by the review and vendor forms)
//   GET  ?u=TOKEN                    one-click unsubscribe from the link in every email
//   POST ?u=TOKEN                    one-click unsubscribe from email apps (List-Unsubscribe-Post)
const { getDb, rowsOf, json, parseBody, clean, ipHash } = require('../lib/common');
const { addSubscriber } = require('../lib/vendor-updates');

function page(title, text) {
  return { statusCode: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body:
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Vendoor Connect</title><meta name="robots" content="noindex">
    <style>body{margin:0;background:#F3E7DA;font-family:Georgia,serif;color:#1E1A17;display:flex;min-height:100vh;align-items:center;justify-content:center}div{background:#fff;border-top:3px solid #C8A96A;padding:44px 40px;max-width:440px;margin:20px;text-align:center}h1{font-weight:normal;font-size:28px;margin:0 0 12px}p{font-family:Arial,sans-serif;font-size:15px;line-height:1.7;color:#4A423C}a{color:#C97A5A}</style></head>
    <body><div><h1>${title}</h1><p>${text}</p><p><a href="https://vendoorconnect.com">Back to Vendoor Connect</a></p></div></body></html>` };
}

exports.handler = async (event) => {
  const token = clean((event.queryStringParameters || {}).u, 80);
  const db = getDb();
  try {
    if (token) {
      const r = rowsOf(await db.sql`UPDATE subscribers SET unsubscribed_at = COALESCE(unsubscribed_at, NOW()) WHERE token = ${token} RETURNING id`);
      if (event.httpMethod === 'POST') return json(200, { ok: true });
      return r.length
        ? page('You\'re unsubscribed', 'You won\'t get any more new vendor emails from us. You can sign up again any time on the Find vendors page.')
        : page('Link not recognised', 'This unsubscribe link isn\'t valid. If you keep getting emails, reply to one and we\'ll remove you straight away.');
    }
    if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
    const data = parseBody(event);
    if (!data) return json(400, { error: 'Invalid request.' });
    if (data.website) return json(200, { ok: true });
    const recent = rowsOf(await db.sql`SELECT COUNT(*)::int AS n FROM subscribers WHERE source = ${'web:' + ipHash(event)} AND created_at > NOW() - INTERVAL '1 day'`)[0];
    if (recent && Number(recent.n) >= 5) return json(429, { error: 'Please try again tomorrow.' });
    const ok = await addSubscriber(db, { email: data.email, name: clean(data.name, 100) || null, source: 'web:' + ipHash(event) });
    if (!ok) return json(400, { error: 'Please enter a valid email address.' });
    return json(200, { ok: true });
  } catch (err) {
    console.error('subscribe error:', err);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
};
