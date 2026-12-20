// The vendor listing plan payment (one plan, paid monthly).
//
// How it works:
//  1. The vendor taps "Pay for next month" (or the link in a reminder email).
//     The server sets the price: the founding rate if it is locked in, the
//     standard rate otherwise. Paystack checkout offers bank transfer, card
//     and USSD.
//  2. Paystack confirms the payment (webhook, or the vendor landing back on
//     the dashboard). We re-check it with Paystack's API, then add one month
//     to the listing, on top of any time it already has.
//  3. Nothing renews by itself. package-reminders emails a pay link before
//     the month ends; 7 days after it ends an unpaid listing is paused.
const crypto = require('crypto');
const { getDb, rowsOf } = require('./common');
const { priceFor, PLAN } = require('./listing-plan');
const VENDOOR = require('../../catalog.js');

const PACKAGES = VENDOOR.PACKAGES;

function siteUrl() {
  return (process.env.URL || 'https://vendoorconnect.com').replace(/\/+$/, '');
}

function newReference() {
  return 'VCP-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(6).toString('hex').toUpperCase();
}

// ----- One-click renew links (in reminder emails, no login needed) -----
// The link can only start a payment for that listing and package, so it is
// harmless if forwarded. It expires after 45 days.
function renewSecret() {
  return process.env.RENEW_SECRET || process.env.PAYSTACK_SECRET_KEY || '';
}
function makeRenewToken(listingId, pkg) {
  const exp = Math.floor(Date.now() / 1000) + 45 * 24 * 3600;
  const body = listingId + '.' + pkg + '.' + exp;
  const sig = crypto.createHmac('sha256', renewSecret()).update(body).digest('base64url').slice(0, 32);
  return Buffer.from(body).toString('base64url') + '.' + sig;
}
function readRenewToken(token) {
  if (!token || !renewSecret()) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  let body;
  try { body = Buffer.from(parts[0], 'base64url').toString('utf8'); } catch (e) { return null; }
  const expected = crypto.createHmac('sha256', renewSecret()).update(body).digest('base64url').slice(0, 32);
  const a = Buffer.from(parts[1]), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const [id, pkg, exp] = body.split('.');
  if (!PACKAGES[pkg] || Number(exp) < Date.now() / 1000) return null;
  return { listingId: parseInt(id, 10), pkg };
}
function renewLink(listingId, pkg) {
  return siteUrl() + '/.netlify/functions/package-checkout?renew=' + encodeURIComponent(makeRenewToken(listingId, pkg));
}

// Opens a Paystack checkout and returns the page to send the vendor to.
async function startCheckout(listing, pkgKey) {
  if (pkgKey !== 'listing') return { ok: false, status: 400, error: 'That plan does not exist.' };
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return { ok: false, status: 500, error: 'Payments are not fully set up yet. Please try again later.' };
  if (listing.status === 'hidden') return { ok: false, status: 400, error: 'This listing is hidden. Please contact us first.' };
  const price = priceFor(listing);
  const pkg = { name: PLAN.name, price };
  const reference = newReference();
  const res = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: listing.vendor_email,
      amount: String(pkg.price * 100),
      currency: 'NGN',
      reference,
      callback_url: siteUrl() + '/vendor-portal.html?package_paid=1',
      metadata: {
        vc_kind: 'package',
        package: 'listing',
        price_naira: price,
        listing_id: listing.id,
        custom_fields: [
          { display_name: 'Plan', variable_name: 'package', value: pkg.name + ' (' + PLAN.term + ')' },
          { display_name: 'Business', variable_name: 'business', value: listing.business_name }
        ]
      }
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.status || !data.data || !data.data.authorization_url) {
    console.error('package checkout init failed', res.status, data && data.message);
    return { ok: false, status: 502, error: 'The secure checkout could not start. Please try again in a minute.' };
  }
  return { ok: true, url: data.data.authorization_url, reference };
}

function readMeta(tx) {
  let m = tx.metadata;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { m = null; } }
  return m || {};
}

// Checks a package payment with Paystack and switches the package on, once.
async function verifyAndApply(reference) {
  const db = getDb();
  const done = rowsOf(await db.sql`SELECT * FROM package_orders WHERE reference = ${reference}`)[0];
  if (done) return { ok: true, order: done, fresh: false };

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return { ok: false, code: 'not_configured', error: 'Payments are not fully set up yet.' };
  const res = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(reference), {
    headers: { Authorization: 'Bearer ' + secret }
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.status || !data.data || data.data.status !== 'success') {
    return { ok: false, code: 'not_successful', error: 'We could not confirm this payment yet.' };
  }
  const tx = data.data;
  const meta = readMeta(tx);
  const pkgKey = meta.package;
  const listingId = parseInt(meta.listing_id, 10);
  if (meta.vc_kind !== 'package' || pkgKey !== 'listing' || !listingId) return { ok: false, code: 'unknown_product', error: 'This payment is not for a vendor listing.' };
  // The lowest price we ever charge is the founding rate; the amount must also
  // match the price this checkout was opened at.
  const minNaira = Math.max(PLAN.foundingPrice, Number(meta.price_naira) || 0);
  if (tx.currency !== 'NGN' || Number(tx.amount) < minNaira * 100) {
    console.error('package verify: amount mismatch', reference, tx.amount, tx.currency, pkgKey);
    return { ok: false, code: 'amount_mismatch', error: 'The amount paid does not match the package price. Please contact us.' };
  }
  const email = tx.customer && tx.customer.email ? String(tx.customer.email).toLowerCase() : null;

  // Claim this reference first so the webhook and the dashboard can't both apply it.
  const claimed = rowsOf(await db.sql`
    INSERT INTO package_orders (reference, listing_id, package, email, amount_kobo, paid_at)
    VALUES (${tx.reference}, ${listingId}, ${pkgKey}, ${email}, ${Number(tx.amount)}, ${tx.paid_at || tx.paidAt || null})
    ON CONFLICT (reference) DO NOTHING
    RETURNING id
  `);
  if (!claimed.length) {
    return { ok: true, order: rowsOf(await db.sql`SELECT * FROM package_orders WHERE reference = ${tx.reference}`)[0], fresh: false };
  }

  let until = null;
  try {
    // One more month. Paid ahead or paid late within the grace days: the new
    // month runs on from the old due date (they stayed listed while late), so
    // renewal dates don't drift. Paused or never paid: a month from today.
    const rows = rowsOf(await db.sql`
      UPDATE listings SET plan_reminded = NULL,
        paid_until = CASE
          WHEN paid_until IS NOT NULL AND paid_until > NOW()::timestamp - (${String(PLAN.graceDays)} || ' days')::interval
            THEN paid_until + INTERVAL '1 month'
          ELSE NOW()::timestamp + INTERVAL '1 month' END
      WHERE id = ${listingId} RETURNING paid_until AS until`);
    until = rows[0] ? rows[0].until : null;
    await db.sql`UPDATE package_orders SET active_until = ${until} WHERE reference = ${tx.reference}`;
  } catch (err) {
    // Release the claim so the next webhook retry can apply it.
    await db.sql`DELETE FROM package_orders WHERE reference = ${tx.reference}`;
    throw err;
  }
  const order = rowsOf(await db.sql`SELECT * FROM package_orders WHERE reference = ${tx.reference}`)[0];
  const listing = rowsOf(await db.sql`SELECT id, business_name, vendor_email FROM listings WHERE id = ${listingId}`)[0] || null;
  return { ok: true, order, listing, fresh: true };
}

// Runs once per new package payment: email the vendor, and give the owner a heads-up.
async function afterApply(r) {
  if (!r || !r.ok || !r.fresh) return;
  const { sendPackageEmail, notifyOwner } = require('./email');
  const listing = r.listing || {};
  const to = listing.vendor_email || r.order.email;
  const price = Math.round(Number(r.order.amount_kobo) / 100);
  try {
    await sendPackageEmail('confirmed', {
      to, businessName: listing.business_name || 'your business', packageName: PLAN.name, price,
      term: PLAN.term, until: r.order.active_until, reference: r.order.reference
    });
  } catch (e) { console.error('payment confirm email failed', e); }
  const lines = [
    (listing.business_name || 'Listing #' + r.order.listing_id) + ' paid ₦' + price.toLocaleString('en-NG') + ' for their listing.',
    'It is paid until ' + new Date(r.order.active_until).toDateString() + '.',
    'Vendor email: ' + (to || 'unknown') + '. Reference: ' + r.order.reference
  ];
  if (!r.listing) lines.push('Heads-up: this listing no longer exists, so nothing could be switched on. Please contact the vendor.');
  try { await notifyOwner('Listing payment: ' + (listing.business_name || 'a vendor'), lines); } catch (e) { console.error('owner notify failed', e); }
}

module.exports = { afterApply, PACKAGES, startCheckout, verifyAndApply, renewLink, readRenewToken, siteUrl };
