// Automatic vendor emails, so the owner doesn't have to send them by hand.
//
//   matchReferrals: when a vendor someone recommended lists on the site, the
//   person who recommended them gets an email with a link to review them.
//
//   runDigest: a weekly "New on Vendoor Connect" email listing the vendors who
//   joined since the last one, grouped by section. Only sent to people who
//   ticked "Email me when new vendors join", every email has a one-click
//   unsubscribe link, and nothing is sent in a week with no new vendors.
const { rowsOf, newToken } = require('./common');

const SITE = 'https://vendoorconnect.com';
const OWNER = 'vendoor.templates@gmail.com';
const FROM = process.env.EMAIL_FROM || 'Vendoor Connect <orders@vendoorconnect.com>';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Section names: [one, many]
const SECTIONS = {
  planning: ['event planner', 'event planners'], catering: ['caterer', 'caterers'], decor: ['decorator', 'decorators and florists'],
  photography: ['photographer', 'photographers and videographers'], makeup: ['makeup artist', 'makeup artists'],
  gele: ['gele stylist', 'gele stylists'], hair: ['hair stylist', 'hair stylists'], nails: ['nail technician', 'nail technicians'],
  lashes: ['lash artist', 'lash artists'], fashion: ['aso-ebi vendor', 'aso-ebi vendors'], tailors: ['tailor', 'tailors'],
  cakes: ['dessert vendor', 'dessert vendors'], venue: ['event centre', 'event centres'], music: ['DJ or band', 'DJs and live bands'],
  mc: ['MC', 'MCs'], drinks: ['drinks vendor', 'drinks and bartending vendors'], rentals: ['rentals vendor', 'rentals vendors'],
  transport: ['car hire service', 'car hire services'], assistant: ['personal assistant', 'personal assistants'],
  ushers: ['usher and event staff team', 'ushers and event staff teams'], other: ['vendor', 'vendors']
};
const HEADINGS = {
  planning: 'Event planners', catering: 'Caterers & food vendors', decor: 'Decorators & florists', photography: 'Photographers & videographers',
  makeup: 'Makeup artists', gele: 'Gele stylists', hair: 'Hair stylists', nails: 'Nails', lashes: 'Lashes', fashion: 'Aso-ebi',
  tailors: 'Tailors', cakes: 'Desserts', venue: 'Event centres', music: 'DJs & live bands', mc: 'MCs', drinks: 'Drinks & bartenders',
  rentals: 'Rentals', transport: 'Car hire', assistant: 'Personal assistants', ushers: 'Ushers & event staff', other: 'Other vendors'
};
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function addSubscriber(db, info) {
  const email = String(info.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return false;
  await db.sql`
    INSERT INTO subscribers (email, name, source, token) VALUES (${email}, ${info.name || null}, ${info.source || null}, ${newToken()})
    ON CONFLICT (email) DO UPDATE SET unsubscribed_at = NULL, name = COALESCE(subscribers.name, EXCLUDED.name)
  `;
  return true;
}

async function send(payload) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  const res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ from: FROM, reply_to: OWNER }, payload)) });
  return { ok: res.ok, error: res.ok ? null : 'Resend ' + res.status };
}

function shell(title, body, button, footer) {
  const btn = button ? `<p style="margin:26px 0 6px"><a href="${button.url}" style="display:inline-block;background:#4A3729;color:#fff;text-decoration:none;font-size:14px;letter-spacing:1px;text-transform:uppercase;padding:14px 26px">${esc(button.text)}</a></p>` : '';
  return `<!doctype html><html><body style="margin:0;background:#F3E7DA;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:580px;margin:0 auto;padding:32px 20px">
    <p style="text-align:center;margin:0 0 6px"><img src="${SITE}/icon-192.png" width="56" height="56" alt="" style="display:inline-block;border:0"></p>
    <p style="text-align:center;font-family:Georgia,serif;font-size:18px;letter-spacing:3px;color:#B08A4F;margin:0 0 24px">VENDOOR CONNECT</p>
    <div style="background:#fff;padding:36px 32px;border-top:3px solid #C8A96A">
      <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:26px;line-height:1.25;color:#1E1A17;margin:0 0 16px">${title}</h1>
      ${body}${btn}
    </div>
    <p style="text-align:center;font-size:12px;line-height:1.7;color:#8A7C6F;margin:20px 0 0">${footer || ''}Vendoor Connect &middot; Lagos, Nigeria &middot; <a href="${SITE}" style="color:#8A7C6F">vendoorconnect.com</a></p>
  </div></body></html>`;
}
const P = 'margin:0 0 14px;font-size:15px;line-height:1.7;color:#4A423C';

// ---------- 1. "The vendor you recommended has joined" ----------
function norm(s) { return String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, ''); }
function handleOf(s) { const m = String(s || '').match(/@([A-Za-z0-9._]{3,})/); return m ? m[1].toLowerCase() : ''; }

async function matchReferrals(db) {
  const refs = rowsOf(await db.sql`
    SELECT id, name, email, subject, details FROM messages
    WHERE kind = 'vendor-referral' AND listing_id IS NULL AND created_at > NOW() - INTERVAL '180 days'
  `);
  if (!refs.length) return 0;
  const listings = rowsOf(await db.sql`
    SELECT id, business_name, category, city, instagram FROM listings WHERE COALESCE(status, 'active') = 'active'
      AND paid_until IS NOT NULL AND paid_until > NOW()::timestamp - INTERVAL '7 days'
  `);
  let sent = 0;
  for (const ref of refs) {
    const want = norm(ref.subject);
    const wantHandle = handleOf(ref.details);
    const hit = listings.find(l => {
      const have = norm(l.business_name);
      if (want && have && (want === have || (want.length >= 5 && have.length >= 5 && (have.indexOf(want) !== -1 || want.indexOf(have) !== -1)))) return true;
      return wantHandle && l.instagram && String(l.instagram).toLowerCase().replace(/^.*instagram\.com\//, '').replace(/[@/]/g, '') === wantHandle;
    });
    if (!hit) continue;
    // Claim the row first so a vendor is never announced twice.
    const claimed = rowsOf(await db.sql`UPDATE messages SET listing_id = ${hit.id} WHERE id = ${ref.id} AND listing_id IS NULL RETURNING id`);
    if (!claimed.length) continue;
    const first = esc(String(ref.name || '').split(' ')[0]);
    const out = await send({
      to: [ref.email], subject: hit.business_name + ' is now on Vendoor Connect',
      html: shell('Good news' + (first ? ', ' + first : ''),
        `<p style="${P}">Thank you for recommending <strong>${esc(hit.business_name)}</strong>. They've now joined Vendoor Connect, so you can leave the review you wanted to write.</p>` +
        `<p style="${P}">It takes about two minutes, and it helps the next client choose with confidence.</p>`,
        { text: 'Write my review', url: SITE + '/reviews.html?vendor=' + hit.id + '#write' })
    }).catch(() => ({ ok: false }));
    if (out.ok) { await db.sql`UPDATE messages SET notified_at = NOW(), status = 'closed' WHERE id = ${ref.id}`; sent++; }
  }
  return sent;
}

// ---------- 2. The weekly "New on Vendoor Connect" email ----------
function countPhrase(n, cat) {
  const s = SECTIONS[cat] || SECTIONS.other;
  return (NUM[n] || String(n)) + ' new ' + (n === 1 ? s[0] : s[1]);
}
function joinList(parts) {
  if (parts.length < 2) return parts.join('');
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}
function buildDigest(listings, sub) {
  const groups = {};
  listings.forEach(l => { (groups[l.category] = groups[l.category] || []).push(l); });
  const cats = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
  const phrases = cats.map(c => countPhrase(groups[c].length, c));
  const subject = 'New on Vendoor Connect: ' + joinList(phrases.slice(0, 3)) + (phrases.length > 3 ? ' and more' : '');
  const first = sub && sub.name ? esc(String(sub.name).split(' ')[0]) : '';
  const sections = cats.map(c => `<p style="margin:24px 0 8px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#B08A4F">${esc(HEADINGS[c] || 'Vendors')}</p>` +
    groups[c].map(l => `<p style="margin:0;padding:12px 0;border-bottom:1px solid #ECE3D8;font-size:15px;line-height:1.5"><a href="${SITE}/vendor-profile.html?id=${l.id}" style="font-family:Georgia,serif;font-size:18px;color:#1E1A17;text-decoration:none">${esc(l.business_name)}</a><br><span style="color:#8A7C6F;font-size:13.5px">${esc(l.city || 'Lagos')}</span></p>`).join('')).join('');
  const unsub = sub && sub.token ? `${SITE}/.netlify/functions/subscribe?u=${encodeURIComponent(sub.token)}` : SITE;
  const html = shell('New on Vendoor Connect',
    `<p style="${P}">Hi${first ? ' ' + first : ''}, we've added ${esc(joinList(phrases))} this week. Take a look at their work and prices, and message them directly on WhatsApp.</p>` +
    sections +
    `<p style="${P};margin-top:26px">Worked with someone great who isn't listed yet? <a href="${SITE}/reviews.html#refer" style="color:#C97A5A">Recommend them</a> and we'll invite them to join.</p>`,
    { text: 'See all vendors', url: SITE + '/find-vendors.html' },
    `You're getting this because you asked to hear when new vendors join. <a href="${unsub}" style="color:#8A7C6F">Unsubscribe</a><br>`);
  const text = 'New on Vendoor Connect\n\nWe\'ve added ' + joinList(phrases) + ' this week.\n\n' +
    cats.map(c => (HEADINGS[c] || 'Vendors') + '\n' + groups[c].map(l => '- ' + l.business_name + ' (' + (l.city || 'Lagos') + '): ' + SITE + '/vendor-profile.html?id=' + l.id).join('\n')).join('\n\n') +
    '\n\nSee all vendors: ' + SITE + '/find-vendors.html\n\nUnsubscribe: ' + unsub;
  return { subject, html, text, unsub };
}

async function newListings(db) {
  // Compared inside the database, so time zones can never shift the window.
  return rowsOf(await db.sql`
    SELECT id, business_name, category, city FROM listings
    WHERE COALESCE(status, 'active') = 'active'
      AND paid_until IS NOT NULL AND paid_until > NOW()::timestamp - INTERVAL '7 days'
      AND created_at > COALESCE((SELECT MAX(sent_at) FROM digest_runs), NOW() - INTERVAL '7 days')
    ORDER BY created_at
  `);
}

// previewTo: email the owner what would go out, without sending or recording a run.
async function runDigest(db, opts) {
  opts = opts || {};
  const listings = await newListings(db);
  if (!listings.length) return { sent: 0, listings: 0, skipped: 'No new vendors since the last email.' };
  if (opts.previewTo) {
    const d = buildDigest(listings, { name: 'Gani', token: '' });
    const out = await send({ to: [opts.previewTo], subject: '[Preview] ' + d.subject, html: d.html, text: d.text });
    return { preview: true, ok: out.ok, listings: listings.length };
  }
  const subs = rowsOf(await db.sql`SELECT email, name, token FROM subscribers WHERE unsubscribed_at IS NULL ORDER BY id`);
  // Record the run first, so a retry never emails the same week twice.
  const run = rowsOf(await db.sql`INSERT INTO digest_runs (listing_ids, recipients) VALUES (${listings.map(l => l.id).join(',')}, 0) RETURNING id`)[0];
  // Resend's batch endpoint sends up to 100 personalised emails per call.
  let sent = 0;
  const key = process.env.RESEND_API_KEY;
  for (let i = 0; i < subs.length; i += 100) {
    const batch = subs.slice(i, i + 100).map(s => {
      const d = buildDigest(listings, s);
      return { from: FROM, reply_to: OWNER, to: [s.email], subject: d.subject, html: d.html, text: d.text,
        headers: { 'List-Unsubscribe': '<' + d.unsub + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
    });
    try {
      const res = await fetch('https://api.resend.com/emails/batch', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(batch) });
      if (res.ok) sent += batch.length; else console.error('digest batch failed', res.status);
    } catch (e) { console.error('digest batch error', e && e.message); }
  }
  await db.sql`UPDATE digest_runs SET recipients = ${sent} WHERE id = ${run.id}`;
  return { sent, listings: listings.length, subscribers: subs.length };
}

module.exports = { addSubscriber, matchReferrals, runDigest, buildDigest };
