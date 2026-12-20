// Sends the "your template is ready" email after a confirmed payment,
// using Resend (resend.com). Needs RESEND_API_KEY set in Netlify.
// Replies go to the owner's Gmail; the owner also gets a copy (BCC).
const { getDb, rowsOf } = require('./common');
const { fileFor } = require('./deliverables');
const VENDOOR = require('../../catalog.js');

function orderItems(order) {
  const list = order && order.items ? String(order.items).split(',') : [order && order.product_slug];
  return list.filter(x => x && VENDOOR.CATALOG[x]).map(slug => ({ slug, name: VENDOOR.CATALOG[slug].name, hasFile: !!fileFor(slug) }));
}

const SITE = 'https://vendoorconnect.com';
const OWNER = 'vendoor.templates@gmail.com';
const FROM = process.env.EMAIL_FROM || 'Vendoor Connect <orders@vendoorconnect.com>';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function naira(kobo) { return '₦' + (Number(kobo) / 100).toLocaleString('en-NG'); }

function buildEmail(order, hasFile) {
  const items = orderItems(order);
  const multi = items.length > 1;
  const name = order.template_name || 'planning template';
  const base = SITE + '/.netlify/functions/download?reference=' + encodeURIComponent(order.reference);
  const linkFor = it => multi ? base + '&item=' + encodeURIComponent(it.slug) : base;
  const link = base;
  const subject = hasFile ? (multi ? 'Your planners are ready to download' : 'Your ' + name + ' is ready to download') : 'Thank you for your order: ' + name;
  const buttons = items.filter(it => it.hasFile).map(it =>
    `<p style="margin:0 0 12px"><a href="${linkFor(it)}" style="display:inline-block;background:#C97A5A;color:#fff;text-decoration:none;font-weight:600;padding:14px 28px;border-radius:2px">Download ${multi ? esc(it.name) : 'your template'}</a></p>`).join('');
  const waiting = items.filter(it => !it.hasFile);
  const partNote = items.some(it => it.hasFile) && waiting.length
    ? `<p style="margin:0 0 20px;color:#5B4636;line-height:1.7">Your <strong>${esc(waiting.map(w => w.name).join(' and '))}</strong> ${waiting.length > 1 ? 'are' : 'is'} being prepared. We'll email ${waiting.length > 1 ? 'them' : 'it'} to you within <strong>24 hours</strong>.</p>`
    : '';

  const steps = hasFile || items.some(it => it.hasFile)
    ? `<div style="margin:0 0 22px">${buttons}</div>${partNote}
       <h2 style="font-family:Georgia,serif;font-size:18px;color:#5B4636;margin:0 0 10px">How to use it</h2>
       <ol style="padding-left:20px;margin:0 0 20px;color:#5B4636;line-height:1.7">
         <li>Click <strong>Download your template</strong> above. It saves a PDF file to your phone or computer.</li>
         <li>Open the PDF. On a phone it opens in your Files or Books app; on a computer, in any PDF reader.</li>
         <li>Fill it in digitally with a PDF app (like Adobe Acrobat Reader or GoodNotes), or print it at home or at a print shop.</li>
         <li>Save the file somewhere safe. Your link works up to 15 times. If you lose this email, you can get your links again anytime at <a href="${SITE}/delivery-policy.html#resend" style="color:#C97A5A">vendoorconnect.com/delivery-policy.html</a>.</li>
       </ol>`
    : `<p style="margin:0 0 20px;color:#5B4636;line-height:1.7">Your template is being prepared. We'll email it to you within <strong>24 hours</strong>, along with simple steps for downloading, printing and filling it in. There's nothing else you need to do.</p>`;

  const html = `<!doctype html><html><body style="margin:0;background:#F8F5EF;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <p style="text-align:center;font-family:Georgia,serif;font-size:20px;letter-spacing:2px;color:#C8A96A;margin:0 0 24px">VENDOOR CONNECT</p>
    <div style="background:#fff;border:1px solid #ECE3D8;padding:32px 28px">
      <h1 style="font-family:Georgia,serif;font-size:24px;color:#5B4636;margin:0 0 12px">Thank you for your order</h1>
      <p style="margin:0 0 22px;color:#5B4636;line-height:1.7">Your payment for the <strong>${esc(name)}</strong> is confirmed.</p>
      ${steps}
      <table style="width:100%;border-top:1px solid #ECE3D8;padding-top:14px;font-size:14px;color:#8A7C6F" cellpadding="4">
        <tr><td>${multi ? 'Templates' : 'Template'}</td><td style="text-align:right;color:#5B4636">${esc(name)}</td></tr>
        <tr><td>Amount paid</td><td style="text-align:right;color:#5B4636">${naira(order.amount_kobo)}</td></tr>
        <tr><td>Order reference</td><td style="text-align:right;color:#5B4636">${esc(order.reference)}</td></tr>
      </table>
      <p style="margin:22px 0 0;font-size:14px;color:#8A7C6F;line-height:1.6">Need help, or bought the wrong template? Just reply to this email. Change-of-mind purchases can be exchanged or turned into store credit within 7 days. See our <a href="${SITE}/refund-policy.html" style="color:#C97A5A">refund policy</a>.</p>
      <p style="margin:14px 0 0;font-size:14px;color:#8A7C6F;line-height:1.6">Once you've used your planner, we'd love your honest review: <a href="${SITE}/reviews.html?about=vendoorconnect#write" style="color:#C97A5A">review Vendoor Connect</a>.</p>
    </div>
    <p style="text-align:center;font-size:12px;color:#8A7C6F;margin:20px 0 0">Vendoor Connect · <a href="${SITE}" style="color:#8A7C6F">vendoorconnect.com</a> · ${OWNER}</p>
  </div></body></html>`;

  const text = [
    'Thank you for your order',
    'Your payment for the ' + name + ' is confirmed.',
    items.some(it => it.hasFile) ? items.filter(it => it.hasFile).map(it => 'Download ' + it.name + ': ' + linkFor(it)).join('\n') + '\n\nHow to use it:\n1. Open the link to save the PDF.\n2. Open it in any PDF app.\n3. Fill it in digitally or print it.\n4. Save the file somewhere safe. The link works up to 15 times.'
            : 'Your template is being prepared and will be emailed to you within 24 hours.',
    'Amount paid: ' + naira(order.amount_kobo),
    'Order reference: ' + order.reference,
    'Need help? Reply to this email. Refund policy: ' + SITE + '/refund-policy.html',
    'Enjoyed your planner? Review Vendoor Connect: ' + SITE + '/reviews.html?about=vendoorconnect#write'
  ].join('\n\n');

  return { subject, html, text };
}

async function sendRaw(to, msg) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], bcc: [OWNER], reply_to: OWNER, subject: msg.subject, html: msg.html, text: msg.text })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { ok: false, error: 'Resend ' + res.status + ': ' + body.slice(0, 300) };
  }
  return { ok: true };
}

// Sends the order email once. force=true (admin "Resend email") sends again.
async function sendOrderEmail(order, force) {
  if (!order || !order.email) return { ok: false, error: 'No buyer email on this order.' };
  if (!process.env.RESEND_API_KEY) return { ok: false, error: 'Email sending is not set up yet.' };
  const db = getDb();
  const its = orderItems(order);
  const hasFile = its.length > 0 && its.every(it => it.hasFile);
  if (!force) {
    // Claim the send atomically so the webhook and the thank-you page can't both send it.
    const claimed = rowsOf(await db.sql`
      UPDATE orders SET email_sent_at = NOW(), email_had_file = ${hasFile}
      WHERE reference = ${order.reference} AND email_sent_at IS NULL
      RETURNING id
    `);
    if (!claimed.length) return { ok: true, skipped: true };
  }
  const r = await sendRaw(order.email, buildEmail(order, hasFile));
  if (!r.ok) {
    console.error('sendOrderEmail failed:', r.error);
    if (!force) await db.sql`UPDATE orders SET email_sent_at = NULL WHERE reference = ${order.reference}`;
    return r;
  }
  if (force) await db.sql`UPDATE orders SET email_sent_at = NOW(), email_had_file = ${hasFile} WHERE reference = ${order.reference}`;
  return { ok: true, hasFile };
}

// Short heads-up to the owner's inbox (new membership enquiry, review dispute).
async function notifyOwner(subject, lines, replyTo) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  const text = lines.join('\n');
  const html = '<div style="font-family:Arial,sans-serif;color:#5B4636;line-height:1.6">' +
    lines.map(l => '<p style="margin:0 0 8px">' + esc(l) + '</p>').join('') +
    '<p style="margin-top:16px"><a href="' + SITE + '/admin.html">Open the admin page</a></p></div>';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ from: FROM, to: [OWNER], subject, html, text }, replyTo ? { reply_to: replyTo } : {}))
    });
    return { ok: res.ok };
  } catch (e) { return { ok: false, error: e && e.message }; }
}

// ----- Vendor package emails -----
// stage: 'confirmed' | 'soon' | 'last' | 'ended'
function fmtDate(d) {
  const dt = new Date(d);
  return isNaN(dt) ? '' : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });
}
function buildPackageEmail(stage, info) {
  const biz = esc(info.businessName), until = fmtDate(info.until), hiddenOn = info.hiddenOn ? fmtDate(info.hiddenOn) : '';
  const price = '₦' + Number(info.price).toLocaleString('en-NG');
  const rate = info.founding ? 'your founding rate of ' + price + ' a month' : price + ' a month' + (info.foundingEnding ? ' (your founding rate ran until 31 December 2027, so your listing is now at the standard rate)' : '');
  const what = info.free ? 'Your free listing' : 'Your listing';
  const copy = {
    confirmed: {
      subject: 'Payment received: ' + info.businessName + ' is listed until ' + until,
      title: 'Thank you, you\'re all set',
      body: `Your payment of <strong>${price}</strong> is confirmed. <strong>${biz}</strong> is listed on Vendoor Connect until <strong>${until}</strong>. Nothing renews or charges you by itself: we'll email you a week before your next month is due.`,
      button: null
    },
    soon: {
      subject: what + ' for ' + info.businessName + ' renews on ' + until,
      title: info.free ? 'Your free period is ending' : 'Your next month is coming up',
      body: `${what} for <strong>${biz}</strong> runs until <strong>${until}</strong>. To keep it in the directory, pay for your next month at ${rate}.` +
        (info.founding ? ' As a founding vendor, you keep this rate until 31 December 2027 as long as your listing stays active. From January 2028 the standard rate applies.' : ''),
      button: 'Pay ' + price + ' for next month'
    },
    last: {
      subject: 'Due tomorrow: ' + info.businessName + ' listing',
      title: 'Your listing is due tomorrow',
      body: `${what} for <strong>${biz}</strong> runs until <strong>${until}</strong>. Pay for your next month below and it carries on without a break.`,
      button: 'Pay ' + price + ' for next month'
    },
    ended: {
      subject: 'Payment due: ' + info.businessName + ' listing',
      title: 'Your listing payment is due',
      body: `${what} for <strong>${biz}</strong> ended on <strong>${until}</strong>. It stays in the directory until <strong>${hiddenOn}</strong> while you pay.` +
        (info.founding ? ' Pay before then to keep your founding rate of ' + price + ' a month. After that date the founding rate can\'t be restored.' : ''),
      button: 'Pay ' + price + ' now'
    },
    paused: {
      subject: info.businessName + ' is paused on Vendoor Connect',
      title: 'Your listing is paused',
      body: `We didn't receive a payment, so <strong>${biz}</strong> is no longer showing in the directory. Nothing has been deleted: your profile, photos and reviews are saved, and your listing comes back as soon as you pay.` +
        (info.lostFounding ? ' Your founding rate has ended, so the listing is now ' + price + ' a month.' : ''),
      button: 'Pay ' + price + ' and go live again'
    }
  }[stage];

  const btn = copy.button
    ? `<p style="margin:0 0 18px"><a href="${info.renewUrl}" style="display:inline-block;background:#C97A5A;color:#fff;text-decoration:none;font-weight:600;padding:14px 28px;border-radius:2px">${esc(copy.button)}</a></p>
       <p style="margin:0 0 18px;font-size:14px;color:#8A7C6F;line-height:1.6">The button opens a secure Paystack checkout. You can pay by bank transfer, card or USSD, and you don't need to log in.</p>`
    : `<p style="margin:0 0 18px"><a href="${SITE}/vendor-portal.html" style="color:#C97A5A">Open your vendor dashboard</a></p>`;

  const html = `<!doctype html><html><body style="margin:0;background:#F8F5EF;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <p style="text-align:center;font-family:Georgia,serif;font-size:20px;letter-spacing:2px;color:#C8A96A;margin:0 0 24px">VENDOOR CONNECT</p>
    <div style="background:#fff;border:1px solid #ECE3D8;padding:32px 28px">
      <h1 style="font-family:Georgia,serif;font-size:24px;color:#5B4636;margin:0 0 12px">${copy.title}</h1>
      <p style="margin:0 0 22px;color:#5B4636;line-height:1.7">${copy.body}</p>
      ${btn}
      ${info.reference ? `<p style="margin:0;font-size:14px;color:#8A7C6F">Payment reference: ${esc(info.reference)}</p>` : ''}
      <p style="margin:18px 0 0;font-size:14px;color:#8A7C6F;line-height:1.6">Questions? Just reply to this email.</p>
    </div>
    <p style="text-align:center;font-size:12px;color:#8A7C6F;margin:20px 0 0">Vendoor Connect · <a href="${SITE}" style="color:#8A7C6F">vendoorconnect.com</a></p>
  </div></body></html>`;
  const text = copy.body.replace(/<[^>]+>/g, '') + '\n\n' +
    (copy.button ? copy.button + ': ' + info.renewUrl : 'Your dashboard: ' + SITE + '/vendor-portal.html') +
    '\n\nQuestions? Just reply to this email.';
  return { subject: copy.subject, html, text };
}

async function sendPackageEmail(stage, info) {
  if (!info.to) return { ok: false, error: 'No vendor email.' };
  const msg = buildPackageEmail(stage, info);
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  const payload = { from: FROM, to: [info.to], reply_to: OWNER, subject: msg.subject, html: msg.html, text: msg.text };
  if (stage === 'confirmed') payload.bcc = [OWNER];
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) return { ok: false, error: 'Resend ' + res.status + ': ' + (await res.text().catch(() => '')).slice(0, 300) };
    return { ok: true };
  } catch (e) { return { ok: false, error: e && e.message }; }
}

// ----- Vendor welcome (sent once, after a vendor confirms their account) -----
function buildWelcomeEmail() {
  const P = 'margin:0 0 14px;font-size:15px;line-height:1.7;color:#5B4636';
  const html = `<!doctype html><html><body style="margin:0;background:#F8F5EF;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <p style="text-align:center;margin:0 0 6px"><img src="${SITE}/icon-192.png" width="56" height="56" alt="" style="display:inline-block;border:0"></p>
    <p style="text-align:center;font-family:Georgia,serif;font-size:18px;letter-spacing:3px;color:#B08A4F;margin:0 0 24px">VENDOOR CONNECT</p>
    <div style="background:#fff;border:1px solid #ECE3D8;padding:34px 30px">
      <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:26px;line-height:1.25;color:#5B4636;margin:0 0 14px">Welcome to Vendoor Connect</h1>
      <p style="${P}">Your vendor account is confirmed. Thank you for joining a growing community of event businesses that clients can find, trust and book with confidence.</p>
      <p style="${P}"><strong>Three steps to get seen:</strong></p>
      <p style="${P}">1. <strong>Create your listing.</strong> It's free until 28 February 2027. Add your best photo, your city, your starting price and your WhatsApp number so clients can reach you in one tap.</p>
      <p style="${P}">2. <strong>Ask your past clients for reviews.</strong> Your dashboard gives you a link to share. Every review is tied to a real event, and confirming your clients adds a Verified client badge, so honest feedback really counts.</p>
      <p style="${P}">3. <strong>Reply to your reviews.</strong> A thoughtful reply shows the next client exactly how you treat people.</p>
      <p style="margin:24px 0 24px"><a href="${SITE}/vendor-portal.html" style="display:inline-block;background:#C97A5A;color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 30px;border-radius:2px">Go to my dashboard</a></p>
      <p style="${P}">List early and you'll get our <a href="${SITE}/vendor-memberships.html" style="color:#C97A5A">founding rate</a> of ₦20,000 a month from March to December 2027, with the Founding Vendor badge and priority placement in the directory. It's for our first 50 vendors, or anyone who lists by 31 January 2027.</p>
      <p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#8A7C6F">Questions? Reply to this email or message us on WhatsApp at 0813 918 9496. We're always happy to help.</p>
      <p style="margin:18px 0 0;font-size:15px;color:#5B4636">Ganiat Asuni<br><span style="color:#8A7C6F;font-size:13px">Founder, Vendoor Connect</span></p>
    </div>
    <p style="text-align:center;font-size:12px;color:#8A7C6F;margin:20px 0 0">Vendoor Connect &middot; <a href="${SITE}" style="color:#8A7C6F">vendoorconnect.com</a></p>
  </div></body></html>`;
  const text = 'Welcome to Vendoor Connect\n\nYour vendor account is confirmed.\n\n1. Create your listing (free until 28 February 2027): ' + SITE + '/vendor-portal.html\n2. Ask your past clients for reviews using the link in your dashboard.\n3. Reply to your reviews.\n\nList by 31 January 2027 (or be one of our first 50 vendors) to lock in the founding rate of N20,000 a month: ' + SITE + '/vendor-memberships.html\n\nQuestions? Reply to this email or WhatsApp 0813 918 9496.\n\nGaniat Asuni, Founder';
  return { subject: 'Welcome to Vendoor Connect', html, text };
}

// Sends the welcome once per email address. Safe to call more than once.
async function sendVendorWelcome(email) {
  const to = String(email || '').toLowerCase().trim();
  if (!to || !process.env.RESEND_API_KEY) return { ok: false };
  const db = getDb();
  const claimed = rowsOf(await db.sql`INSERT INTO vendor_welcomes (email) VALUES (${to}) ON CONFLICT DO NOTHING RETURNING email`);
  if (!claimed.length) return { ok: true, skipped: true };
  const msg = buildWelcomeEmail();
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: OWNER, subject: msg.subject, html: msg.html, text: msg.text })
    });
    if (!res.ok) throw new Error('Resend ' + res.status);
    return { ok: true };
  } catch (e) {
    console.error('welcome email failed', e && e.message);
    await db.sql`DELETE FROM vendor_welcomes WHERE email = ${to}`; // let a later login retry
    return { ok: false };
  }
}

// ----- Review emails (reviewers never need an account) -----
function reviewShell(title, bodyHtml, button, noFooter) {
  const btn = button ? `<p style="margin:24px 0"><a href="${button.url}" style="display:inline-block;background:#C97A5A;color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;border-radius:2px">${esc(button.text)}</a></p>` : '';
  return `<!doctype html><html><body style="margin:0;background:#F8F5EF;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <p style="text-align:center;margin:0 0 6px"><img src="${SITE}/icon-192.png" width="56" height="56" alt="" style="display:inline-block;border:0"></p>
    <p style="text-align:center;font-family:Georgia,serif;font-size:18px;letter-spacing:3px;color:#B08A4F;margin:0 0 24px">VENDOOR CONNECT</p>
    <div style="background:#fff;border:1px solid #ECE3D8;padding:34px 30px">
      <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:25px;line-height:1.25;color:#5B4636;margin:0 0 14px">${title}</h1>
      ${bodyHtml}${btn}
      ${noFooter ? '' : '<p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#8A7C6F">Questions? Just reply to this email.</p>'}
    </div>
    <p style="text-align:center;font-size:12px;color:#8A7C6F;margin:20px 0 0">Vendoor Connect &middot; <a href="${SITE}" style="color:#8A7C6F">vendoorconnect.com</a></p>
  </div></body></html>`;
}
const RP = 'margin:0 0 14px;font-size:15px;line-height:1.7;color:#5B4636';
function reviewAbout(r) { return r.review_type === 'platform' ? 'Vendoor Connect' : (r.vendor_name || 'the vendor'); }
function quoteBox(r) {
  const stars = '&#9733;'.repeat(Math.max(1, Math.min(5, Number(r.rating) || 0)));
  return `<div style="border-left:3px solid #C8A96A;background:#FBF7F1;padding:14px 18px;margin:0 0 18px"><p style="margin:0 0 6px;color:#C8A96A;font-size:15px">${stars}</p><p style="margin:0;font-size:14.5px;line-height:1.7;color:#5B4636;font-style:italic">${esc(String(r.review_text || '').slice(0, 600))}</p></div>`;
}
async function sendResend(payload) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  try {
    const res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ from: FROM, reply_to: OWNER }, payload)) });
    if (!res.ok) return { ok: false, error: 'Resend ' + res.status };
    return { ok: true };
  } catch (e) { return { ok: false, error: e && e.message }; }
}
function reviewLink(r) {
  return r.review_type === 'platform' ? SITE + '/reviews.html?about=vendoorconnect'
    : (r.vendor_id ? SITE + '/vendor-profile.html?id=' + r.vendor_id : SITE + '/reviews.html');
}
// stage: 'received' | 'published' | 'info'
const POLICY_URL = SITE + '/review-policy.html';
function niceDate(d) {
  try { return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }); } catch (e) { return ''; }
}
// Emails for the go-live flow and for disputes. The reviewer never sees the vendor's reasons.
async function sendReviewFlowEmail(stage, r, note) {
  const first = esc(String(r.reviewer_name || '').split(' ')[0]);
  const about = esc(reviewAbout(r));
  const hi = 'Hi' + (first ? ' ' + first : '') + ', ';
  let subject, html;
  if (stage === 'confirm') {
    subject = 'Confirm your review of ' + reviewAbout(r);
    html = reviewShell('One click to publish your review',
      `<p style="${RP}">${hi}thank you for reviewing <strong>${about}</strong>. Please confirm this is your email address and your review will go live.</p>${quoteBox(r)}` +
      `<p style="${RP}">If you didn't write this review, you can ignore this email and nothing will be published.</p>`,
      { text: 'Confirm and publish my review', url: SITE + '/reviews.html?confirm=' + encodeURIComponent(r.email_token) + '#write' });
  } else if (stage === 'held') {
    subject = 'Your review of ' + reviewAbout(r) + ' is saved';
    html = reviewShell('Your review is saved',
      `<p style="${RP}">${hi}your email is confirmed. <strong>${about}</strong> isn't listed on Vendoor Connect yet, so we're keeping your review safe and inviting them to join for free.</p>${quoteBox(r)}` +
      `<p style="${RP}">As soon as they list, your review goes live on their profile and we'll email you. You don't need to do anything else. If you have their Instagram or WhatsApp and didn't add it, just reply to this email with it. It helps us reach them faster.</p>`);
  } else if (stage === 'checking') {
    subject = 'Your review of ' + reviewAbout(r) + ' is being checked';
    html = reviewShell('Thank you, we\'re taking a quick look',
      `<p style="${RP}">${hi}your email is confirmed. Our automatic checks asked a member of our team to read your review before it goes live. This usually happens when a review has a phone number, link or strong language in it. We aim to finish within 48 hours and will email you either way.</p>${quoteBox(r)}` +
      `<p style="${RP}">You can read what we publish in our <a href="${POLICY_URL}" style="color:#8A6A3B">review policy</a>.</p>`);
  } else if (stage === 'disputed') {
    subject = 'We\'re checking your review of ' + reviewAbout(r);
    html = reviewShell('Your review is being checked',
      `<p style="${RP}">${hi}${about} has asked us to check your review against our <a href="${POLICY_URL}" style="color:#8A6A3B">review policy</a>. This is a normal part of how we keep reviews fair.</p>${quoteBox(r)}` +
      `<p style="${RP}">You don't need to do anything right now. If we need proof of your booking, such as an invoice, receipt, bank transfer or booking message, we'll email you and give you 10 days to send it. Proof is never shown publicly.</p>`);
  } else if (stage === 'proof') {
    subject = 'Please send proof of your booking with ' + reviewAbout(r);
    html = reviewShell('Can you help us confirm your booking?',
      `<p style="${RP}">${hi}as part of checking your review of <strong>${about}</strong>, please reply to this email with proof that you booked them, such as an invoice, receipt, bank transfer screenshot or booking message.</p>` +
      (note ? `<div style="background:#FBF7F1;padding:14px 18px;margin:0 0 18px;font-size:15px;line-height:1.7;color:#5B4636">${esc(note).replace(/\n/g, '<br>')}</div>` : '') +
      `<p style="${RP}"><strong>Please reply by ${esc(niceDate(r.proof_due_at))}.</strong> Proof is never shown publicly and is only seen by our team.</p>${quoteBox(r)}`, null, true);
  } else if (stage === 'kept') {
    subject = 'Your review of ' + reviewAbout(r) + ' stays up';
    html = reviewShell('Your review stays up',
      `<p style="${RP}">${hi}we've finished checking your review of <strong>${about}</strong>. It meets our review policy and stays published. Thank you for your patience.</p>`,
      { text: 'See your review', url: reviewLink(r) });
  } else if (stage === 'removed') {
    subject = 'An update on your review of ' + reviewAbout(r);
    html = reviewShell('An update on your review',
      `<p style="${RP}">${hi}we've finished checking your review of <strong>${about}</strong>. We found that it doesn't meet our <a href="${POLICY_URL}" style="color:#8A6A3B">review policy</a>, so it is no longer published.</p>` +
      (note ? `<p style="${RP}">${esc(note)}</p>` : '') +
      `<p style="${RP}">If you think we've made a mistake, just reply to this email.</p>`, null);
  } else return { ok: false };
  return sendResend({ to: [r.reviewer_email], subject, html });
}

// Tells the vendor where their dispute stands.
async function sendVendorDisputeEmail(vendorEmail, r, stage, note) {
  if (!vendorEmail) return { ok: false };
  const name = esc(r.vendor_name);
  let subject, html;
  if (stage === 'received') {
    subject = 'We received your review dispute';
    html = reviewShell('Your dispute is with our team',
      `<p style="${RP}">We've received your dispute of a review of <strong>${name}</strong>. The review stays up while we check it against our <a href="${POLICY_URL}" style="color:#8A6A3B">review policy</a>, unless we decide to hide it during the check. We'll email you when we decide.</p>${quoteBox(r)}`, null);
  } else if (stage === 'proof') {
    subject = 'Please send proof for your review dispute';
    html = reviewShell('Can you send us proof?',
      `<p style="${RP}">To finish checking your dispute of a review of <strong>${name}</strong>, please reply to this email with anything that supports it, such as your booking records or messages with this client.</p>` +
      (note ? `<div style="background:#FBF7F1;padding:14px 18px;margin:0 0 18px;font-size:15px;line-height:1.7;color:#5B4636">${esc(note).replace(/\n/g, '<br>')}</div>` : '') +
      `<p style="${RP}"><strong>Please reply by ${esc(niceDate(r.proof_due_at))}.</strong> We have asked the reviewer for proof too.</p>${quoteBox(r)}`, null, true);
  } else if (stage === 'kept') {
    subject = 'Decision on your review dispute';
    html = reviewShell('The review stays up',
      `<p style="${RP}">We've checked the review of <strong>${name}</strong> against our review policy and it stays published. We don't decide who is right in a disagreement; we only check against the policy. You can still post a public reply from your dashboard.</p>${quoteBox(r)}`,
      { text: 'Reply from my dashboard', url: SITE + '/vendor-portal.html?tab=reviews' });
  } else if (stage === 'removed') {
    subject = 'Decision on your review dispute';
    html = reviewShell('The review has been removed',
      `<p style="${RP}">We've checked the review of <strong>${name}</strong> and found that it doesn't meet our review policy, so it is no longer published.</p>${quoteBox(r)}`, null);
  } else return { ok: false };
  return sendResend({ to: [vendorEmail], subject, html });
}

// Weekly: live reviews this vendor hasn't confirmed yet.
async function sendVendorReminder(vendorEmail, businessName, reviews) {
  if (!vendorEmail || !reviews.length) return { ok: false };
  const n = reviews.length;
  const list = reviews.slice(0, 5).map(r => `<p style="margin:0;padding:10px 0;border-bottom:1px solid #ECE3D8;font-size:14.5px;line-height:1.6;color:#5B4636"><strong>${esc(String(r.reviewer_name || '').split(' ')[0])}</strong>, ${'&#9733;'.repeat(Math.max(1, Math.min(5, Number(r.rating) || 0)))}<br><span style="color:#8A7C6F">${esc(eventLine(r) || 'Event details in your dashboard')}</span></p>`).join('');
  return sendResend({ to: [vendorEmail], subject: n === 1 ? 'A client review is waiting for you to confirm' : n + ' client reviews are waiting for you to confirm',
    html: reviewShell(n === 1 ? 'One review to confirm' : n + ' reviews to confirm',
      `<p style="${RP}">These reviews of <strong>${esc(businessName)}</strong> are live, but they don't show the <strong>Verified client</strong> badge yet. If these were your clients, one tap in your dashboard adds the badge. Verified reviews build more trust with new clients.</p>${list}` +
      (n > 5 ? `<p style="${RP}">And ${n - 5} more in your dashboard.</p>` : '') +
      `<p style="${RP};margin-top:16px">Don't recognise a booking? Follow up with the client, or dispute it under our <a href="${POLICY_URL}" style="color:#8A6A3B">review policy</a>.</p>`,
      { text: 'Confirm my clients', url: SITE + '/vendor-portal.html?tab=reviews' }) });
}

// An enquiry from a vendor's profile: to the vendor (Reply goes to the client),
// then a copy to the client.
async function sendVendorEnquiry(l, e) {
  const rows = [['Name', e.name], ['Email', e.email], ['Phone or WhatsApp', e.phone], ['Event', e.eventType], ['Date', e.eventDate], ['Guests', e.guests]]
    .filter(x => x[1]).map(x => `<tr><td style="padding:7px 0;border-bottom:1px solid #ECE3D8;color:#8A7C6F;width:150px">${x[0]}</td><td style="padding:7px 0;border-bottom:1px solid #ECE3D8">${esc(x[1])}</td></tr>`).join('');
  const box = `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 18px;font-size:14.5px;color:#5B4636">${rows}</table>` +
    `<div style="background:#FBF7F1;padding:14px 18px;margin:0 0 18px;font-size:15px;line-height:1.7;color:#5B4636">${esc(e.message).replace(/\n/g, '<br>')}</div>`;
  const first = esc(String(e.name).split(' ')[0]);
  const toVendor = await sendResend({ to: [l.vendor_email], reply_to: e.email, subject: 'New enquiry from ' + e.name + ' on Vendoor Connect',
    html: reviewShell('You have a new enquiry',
      `<p style="${RP}"><strong>${first}</strong> found <strong>${esc(l.business_name)}</strong> on Vendoor Connect and would like to hear from you.</p>${box}` +
      `<p style="${RP}"><strong>Just reply to this email</strong> to answer ${first} directly. Clients who hear back quickly are far more likely to book.</p>`, null) });
  await sendResend({ to: [e.email], subject: 'Your message to ' + l.business_name,
    html: reviewShell('Your message is on its way',
      `<p style="${RP}">Hi ${first}, we've sent your message to <strong>${esc(l.business_name)}</strong>. They'll reply to you at this email address${e.phone ? ' or on ' + esc(e.phone) : ''}.</p>${box}` +
      `<p style="${RP}">After your event, we'd love to hear how it went. Your review helps the next client choose with confidence.</p>`,
      { text: 'See their profile', url: SITE + '/vendor-profile.html?id=' + l.id }) }).catch(() => {});
  return toVendor;
}

const FLOW_STAGES = ['held', 'confirm', 'checking', 'disputed', 'proof', 'kept', 'removed'];
async function sendReviewerEmail(stage, r, note) {
  if (!r || !r.reviewer_email) return { ok: false };
  if (FLOW_STAGES.indexOf(stage) !== -1) return sendReviewFlowEmail(stage, r, note);
  const first = esc(String(r.reviewer_name || '').split(' ')[0]);
  const about = esc(reviewAbout(r));
  let subject, html;
  if (stage === 'received') {
    subject = 'Thank you for your review of ' + reviewAbout(r);
    html = reviewShell('Thank you' + (first ? ', ' + first : ''),
      `<p style="${RP}">We've received your review of <strong>${about}</strong>.` + (r.verification === 'awaiting_vendor'
        ? ` Every review on Vendoor Connect is tied to a real event, so we're confirming your event with ${about} first. A representative on our team then reads it before it goes live, and we'll email you as soon as it's published.`
        : ` A representative on our team reads every review before it goes live, usually within 48 hours, and we'll email you as soon as it's published.`) + `</p>${eventBox(r)}${quoteBox(r)}<p style="${RP}">Honest reviews like yours help the next client choose with confidence. Thank you so much for taking the time.</p>`);
  } else if (stage === 'published') {
    subject = 'Your review of ' + reviewAbout(r) + ' is live';
    html = reviewShell('Your review is live',
      `<p style="${RP}">Thank you${first ? ', ' + first : ''}. ` + (r.review_type === 'platform'
        ? `Your review of <strong>Vendoor Connect</strong> is now live on our site.`
        : `Your review of <strong>${about}</strong> is now published on Vendoor Connect.`) + `</p>${quoteBox(r)}`,
      { text: 'See your review', url: reviewLink(r) });
  } else {
    subject = 'A quick question about your review of ' + reviewAbout(r);
    html = reviewShell('A quick question about your review',
      `<p style="${RP}">Hi${first ? ' ' + first : ''}, thank you for reviewing <strong>${about}</strong>. Before we publish it, we'd like to check one thing with you:</p><div style="background:#FBF7F1;padding:14px 18px;margin:0 0 18px;font-size:15px;line-height:1.7;color:#5B4636">${esc(note || '').replace(/\n/g, '<br>')}</div><p style="${RP}"><strong>Just reply to this email</strong> and we'll take it from there. Here's the review you sent:</p>${quoteBox(r)}`, null, true);
  }
  return sendResend({ to: [r.reviewer_email], subject, html });
}

// The event a review is about, e.g. "Traditional wedding, March 2027, Lekki"
function eventLine(r) {
  return [r.event_type, r.event_date, r.event_area].filter(Boolean).join(', ');
}
function eventBox(r) {
  const line = eventLine(r);
  if (!line && !r.service_provided) return '';
  return `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 18px;font-size:14.5px;color:#5B4636">` +
    (line ? `<tr><td style="padding:8px 0;border-bottom:1px solid #ECE3D8;color:#8A7C6F;width:120px">Event</td><td style="padding:8px 0;border-bottom:1px solid #ECE3D8">${esc(line)}</td></tr>` : '') +
    (r.service_provided ? `<tr><td style="padding:8px 0;border-bottom:1px solid #ECE3D8;color:#8A7C6F">Service</td><td style="padding:8px 0;border-bottom:1px solid #ECE3D8">${esc(r.service_provided)}</td></tr>` : '') +
    `</table>`;
}

// Asks a listed vendor to confirm the event behind a new review.
async function sendVendorConfirmRequest(vendorEmail, r) {
  if (!vendorEmail) return { ok: false };
  const first = esc(String(r.reviewer_name || '').split(' ')[0]);
  return sendResend({ to: [vendorEmail], subject: 'You have a new review. Please confirm the event',
    html: reviewShell('A client has reviewed your business',
      `<p style="${RP}"><strong>${first || 'A client'}</strong> has reviewed <strong>${esc(r.vendor_name)}</strong> for this event. The review is now live on your profile.</p>${eventBox(r)}${quoteBox(r)}` +
      `<p style="${RP}">From your dashboard you can:</p>` +
      `<p style="${RP}"><strong>Confirm the event</strong> if this was your client. A <strong>Verified client</strong> badge then shows on the review.<br><strong>Follow up with the client</strong> if you'd like to talk it through, or if you don't recognise the booking.<br><strong>Reply publicly</strong> so future clients hear your side.</p>` +
      `<p style="${RP}">Vendors can't remove or hide reviews. If you believe this person was never your client, or the review breaks our <a href="${POLICY_URL}" style="color:#8A6A3B">review policy</a>, you can dispute it once from your dashboard.</p>`,
      { text: 'Respond from my dashboard', url: SITE + '/vendor-portal.html?tab=reviews' }) });
}

// A review link for one client and one event, sent by a vendor or by us.
async function sendReviewInvite(invite, aboutName) {
  if (!invite || !invite.client_email) return { ok: false };
  const first = esc(String(invite.client_name || '').split(' ')[0]);
  const platform = invite.review_type === 'platform';
  const url = SITE + '/reviews.html?code=' + encodeURIComponent(invite.token) + '#write';
  return sendResend({ to: [invite.client_email],
    subject: platform ? 'How was your experience with Vendoor Connect?' : esc(aboutName) + ' would love your review',
    html: reviewShell('Hi' + (first ? ' ' + first : '') + ', how did it go?',
      (platform
        ? `<p style="${RP}">Thank you for choosing Vendoor Connect. We'd be grateful for a short, honest review of your experience.</p>`
        : `<p style="${RP}"><strong>${esc(aboutName)}</strong> has asked you to review their work on Vendoor Connect, where clients in Nigeria and abroad find vendors they can trust.</p>`) +
      eventBox(invite) +
      `<p style="${RP}">It takes about two minutes. This link is for you only and is already linked to your event, so there's nothing to verify.</p>`,
      { text: 'Write my review', url }) });
}

// The vendor wants to follow up before the review is published.
async function sendClientFollowUp(r, listing, note) {
  if (!r || !r.reviewer_email) return { ok: false };
  const first = esc(String(r.reviewer_name || '').split(' ')[0]);
  const contact = [listing && listing.whatsapp ? 'WhatsApp ' + listing.whatsapp : '', listing && listing.vendor_email ? listing.vendor_email : ''].filter(Boolean).map(esc).join(' or ');
  return sendResend({ to: [r.reviewer_email], subject: esc(r.vendor_name) + ' would like to follow up on your review',
    html: reviewShell('A message about your review',
      `<p style="${RP}">Hi${first ? ' ' + first : ''}, thank you again for reviewing <strong>${esc(r.vendor_name)}</strong>. They've asked to follow up with you about it:</p>` +
      `<div style="background:#FBF7F1;padding:14px 18px;margin:0 0 18px;font-size:15px;line-height:1.7;color:#5B4636">${esc(note || '').replace(/\n/g, '<br>')}</div>` +
      (contact ? `<p style="${RP}">You can reach them on ${contact}.</p>` : '') +
      `<p style="${RP}">Your review has not been changed or removed, and only you can change it. If things were resolved and you'd like to update your review, just reply to this email. Otherwise it stays as it is.</p>`, null) });
}

// Tells a listed vendor that a new review of their business is live.
async function sendVendorNewReviewEmail(vendorEmail, r) {
  if (!vendorEmail) return { ok: false };
  return sendResend({ to: [vendorEmail], subject: 'You have a new review on Vendoor Connect',
    html: reviewShell('You have a new review',
      `<p style="${RP}">A client has reviewed <strong>${esc(r.vendor_name)}</strong> on Vendoor Connect. It's now live on your profile.</p>${quoteBox(r)}<p style="${RP}">A short, thoughtful reply shows future clients how you treat people. You can reply from your vendor dashboard.</p>`,
      { text: 'Reply from my dashboard', url: SITE + '/vendor-portal.html' }) });
}

module.exports = { sendVendorEnquiry, sendVendorReminder, sendVendorDisputeEmail, eventLine, sendVendorConfirmRequest, sendReviewInvite, sendClientFollowUp, sendReviewerEmail, sendVendorNewReviewEmail, sendVendorWelcome, buildWelcomeEmail, sendOrderEmail, buildEmail, notifyOwner, sendPackageEmail, buildPackageEmail };
