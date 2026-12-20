// Shared helpers for every Netlify Function on the site.
// Keeping these in one place means a fix here fixes every endpoint.
const { getDatabase } = require('@netlify/database');
const crypto = require('crypto');

// Email address(es) allowed into admin.html (review approval, orders).
// Lower-case only. Can also be set in Netlify as an ADMIN_EMAILS env var
// (comma-separated) without touching code.
const DEFAULT_ADMIN_EMAILS = ['vendoor.templates@gmail.com'];

let cachedDb = null;
let schemaReady = null;

// Safety net: makes sure the October 2026 columns/tables exist even if the
// deploy-time migration hasn't run. Every statement is idempotent and runs
// at most once per function instance.
async function ensureSchema(base) {
  const steps = [
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS reviewer_email TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS event_type TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS ip_hash TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_reply TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_reply_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMP`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS whatsapp TEXT`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS instagram TEXT`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'`,
    () => base.sql`CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY, reference TEXT NOT NULL UNIQUE, product_slug TEXT NOT NULL, template_name TEXT,
        email TEXT, amount_kobo INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'NGN', paid_at TIMESTAMP,
        download_count INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMP`,
    () => base.sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS email_had_file BOOLEAN`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS review_type TEXT NOT NULL DEFAULT 'vendor'`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS membership TEXT`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS membership_until TIMESTAMP`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS featured_until TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_reason TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS disputed_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_resolved_at TIMESTAMP`,
    () => base.sql`CREATE TABLE IF NOT EXISTS listing_stats (
        listing_id INTEGER NOT NULL, day DATE NOT NULL DEFAULT CURRENT_DATE, kind TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (listing_id, day, kind))`,
    () => base.sql`CREATE TABLE IF NOT EXISTS membership_inquiries (
        id SERIAL PRIMARY KEY, business_name TEXT NOT NULL, contact_name TEXT, email TEXT NOT NULL, phone TEXT,
        interest TEXT NOT NULL, listing_id INTEGER, message TEXT, status TEXT NOT NULL DEFAULT 'new', ip_hash TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`CREATE TABLE IF NOT EXISTS liaison_requests (
        id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, service TEXT NOT NULL,
        event_type TEXT, event_date TEXT, location TEXT, guests TEXT, based TEXT, message TEXT,
        status TEXT NOT NULL DEFAULT 'new', ip_hash TEXT, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS featured_package TEXT`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS featured_reminded TEXT`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS membership_reminded TEXT`,
    () => base.sql`CREATE TABLE IF NOT EXISTS package_orders (
        id SERIAL PRIMARY KEY, reference TEXT NOT NULL UNIQUE, listing_id INTEGER, package TEXT NOT NULL, email TEXT,
        amount_kobo INTEGER NOT NULL, paid_at TIMESTAMP, active_until TIMESTAMP, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS items TEXT`,
    () => base.sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS resent_at TIMESTAMP`,
    () => base.sql`CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, subject TEXT,
        details TEXT, message TEXT, status TEXT NOT NULL DEFAULT 'new', ip_hash TEXT, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`CREATE TABLE IF NOT EXISTS site_views (day DATE NOT NULL DEFAULT CURRENT_DATE, path TEXT NOT NULL, source TEXT NOT NULL,
        country TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, path, source, country))`,
    () => base.sql`CREATE TABLE IF NOT EXISTS site_visitors (day DATE NOT NULL DEFAULT CURRENT_DATE, vhash TEXT NOT NULL, PRIMARY KEY (day, vhash))`,
    () => base.sql`CREATE TABLE IF NOT EXISTS vendor_welcomes (email TEXT PRIMARY KEY, sent_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS published_email_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS info_requested_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS info_note TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS event_date TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS event_area TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS service_provided TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS reviewer_phone TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS order_reference TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS verification TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_asked_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_responded_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_response_note TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS invite_id INTEGER`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP`,
    () => base.sql`CREATE TABLE IF NOT EXISTS review_invites (
        id SERIAL PRIMARY KEY, token TEXT NOT NULL UNIQUE, review_type TEXT NOT NULL DEFAULT 'vendor', listing_id INTEGER,
        client_name TEXT NOT NULL, client_email TEXT NOT NULL, event_type TEXT, event_date TEXT, event_area TEXT,
        service_provided TEXT, created_by TEXT, created_at TIMESTAMP NOT NULL DEFAULT NOW(), used_at TIMESTAMP, review_id INTEGER)`,
    () => base.sql`CREATE TABLE IF NOT EXISTS subscribers (id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, source TEXT,
        token TEXT NOT NULL UNIQUE, created_at TIMESTAMP NOT NULL DEFAULT NOW(), unsubscribed_at TIMESTAMP)`,
    () => base.sql`CREATE TABLE IF NOT EXISTS digest_runs (id SERIAL PRIMARY KEY, sent_at TIMESTAMP NOT NULL DEFAULT NOW(), listing_ids TEXT, recipients INTEGER NOT NULL DEFAULT 0)`,
    () => base.sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS listing_id INTEGER`,
    () => base.sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS notified_at TIMESTAMP`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS paid_until TIMESTAMP`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS plan_reminded TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS email_token TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS auto_flags TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS published_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_reason_code TEXT`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_hidden BOOLEAN NOT NULL DEFAULT FALSE`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS proof_requested_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS proof_due_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_outcome TEXT`,
    () => base.sql`UPDATE reviews SET published_at = COALESCE(moderated_at, created_at) WHERE status = 'approved' AND published_at IS NULL`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS unlisted_contact TEXT`,
    () => base.sql`ALTER TABLE listings ADD COLUMN IF NOT EXISTS packages TEXT`,
    () => base.sql`CREATE TABLE IF NOT EXISTS listing_photos (id SERIAL PRIMARY KEY, listing_id INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0,
        data_url TEXT NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    () => base.sql`CREATE INDEX IF NOT EXISTS idx_listing_photos_listing ON listing_photos (listing_id)`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS held_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_reminded_at TIMESTAMP`,
    () => base.sql`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_reminders INTEGER NOT NULL DEFAULT 0`,
    () => base.sql`UPDATE listings SET paid_until = TIMESTAMP '2027-02-28 22:59:59' WHERE paid_until IS NULL AND NOW()::timestamp < TIMESTAMP '2027-02-28 22:59:59'`,
    () => base.sql`UPDATE listings SET membership = 'founding', membership_until = NULL
        WHERE NOW()::timestamp < TIMESTAMP '2027-01-31 22:59:59' AND id IN (SELECT id FROM listings ORDER BY created_at LIMIT 50)`
  ];
  const probe = await base.sql`
    SELECT
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'reviews' AND column_name IN ('status','reviewer_email','event_type','ip_hash','vendor_reply','vendor_reply_at','moderated_at')) AS r,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'listings' AND column_name IN ('whatsapp','instagram','status')) AS l,
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name = 'orders') AS o,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'orders' AND column_name IN ('email_sent_at','email_had_file')) AS e,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'reviews' AND column_name = 'review_type') AS t,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'listings' AND column_name IN ('membership','membership_until','featured_until')) AS m,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'reviews' AND column_name IN ('dispute_reason','disputed_at','dispute_resolved_at')) AS d,
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name IN ('listing_stats','membership_inquiries','liaison_requests')) AS s,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'listings' AND column_name IN ('featured_package','featured_reminded','membership_reminded')) AS fp,
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name IN ('package_orders','messages','site_views','site_visitors','vendor_welcomes')) AS po,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'orders' AND column_name IN ('items','resent_at')) AS oi,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'reviews' AND column_name IN ('published_email_at','info_requested_at','info_note')) AS rn,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'reviews' AND column_name IN ('event_date','event_area','service_provided','reviewer_phone','order_reference','verification','vendor_asked_at','vendor_responded_at','vendor_response_note','invite_id','verified_at')) AS rv,
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name = 'review_invites') AS ri,
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name IN ('subscribers','digest_runs')) AS sd,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'messages' AND column_name IN ('listing_id','notified_at')) AS mn,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'listings' AND column_name IN ('paid_until','plan_reminded')) AS lp,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'reviews' AND column_name IN ('email_token','email_confirmed_at','auto_flags','published_at','dispute_reason_code','dispute_hidden','proof_requested_at','proof_due_at','dispute_outcome','unlisted_contact','held_at','vendor_reminded_at','vendor_reminders')) AS lv,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_name = 'listings' AND column_name = 'packages') +
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name = 'listing_photos') AS lx
  `;
  const p = rowsOf(probe)[0] || {};
  if (Number(p.r) === 7 && Number(p.l) === 3 && Number(p.o) === 1 && Number(p.e) === 2 && Number(p.t) === 1
      && Number(p.m) === 3 && Number(p.d) === 3 && Number(p.s) === 3
      && Number(p.fp) === 3 && Number(p.po) === 5 && Number(p.oi) === 2 && Number(p.rn) === 3
      && Number(p.rv) === 11 && Number(p.ri) === 1 && Number(p.sd) === 2 && Number(p.mn) === 2 && Number(p.lp) === 2 && Number(p.lv) === 13 && Number(p.lx) === 2) return;
  for (const step of steps) {
    try { await step(); } catch (e) { console.error('ensureSchema step failed:', e && e.message); }
  }
}

function getDb() {
  if (cachedDb) return cachedDb;
  let base = global.__VENDOOR_TEST_DB__; // local tests only
  if (!base) {
    const url = process.env.NETLIFY_DB_URL
      || process.env.NETLIFY_DATABASE_URL
      || process.env.DATABASE_URL
      || process.env.NEON_DATABASE_URL
      || process.env.POSTGRES_URL;
    base = url ? getDatabase({ connectionString: url }) : getDatabase();
  }
  cachedDb = {
    sql: async function () {
      if (!schemaReady) schemaReady = ensureSchema(base).catch(function (e) { console.error('ensureSchema failed:', e && e.message); });
      await schemaReady;
      return base.sql.apply(base, arguments);
    }
  };
  return cachedDb;
}

// @netlify/database resolves to a plain array of rows; other drivers use { rows }.
function rowsOf(result) {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.rows)) return result.rows;
  return [];
}

function json(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, extraHeaders || {}),
    body: JSON.stringify(body)
  };
}

// Public read endpoints: let Netlify's CDN serve one cached copy per URL for a
// minute (and a slightly stale copy while it refreshes), so a rush of visitors
// costs a handful of database queries instead of one per visitor.
const PUBLIC_CACHE = {
  'Cache-Control': 'public, max-age=0, must-revalidate',
  'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=60, stale-while-revalidate=300',
  'Netlify-Vary': 'query'
};

// Listing photos are served by listing-photo, never inlined in list responses.
function photoUrl(l) {
  if (!l || !l.has_photo) return null;
  const v = l.updated_at ? new Date(l.updated_at).getTime() : 0;
  return '/.netlify/functions/listing-photo?id=' + l.id + '&v=' + v;
}

function parseBody(event) {
  try { return JSON.parse(event.body || '{}'); } catch (e) { return null; }
}

function currentUser(context) {
  return (context && context.clientContext && context.clientContext.user) || null;
}

function adminEmails() {
  const fromEnv = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return fromEnv.length ? fromEnv : DEFAULT_ADMIN_EMAILS;
}

function isAdmin(user) {
  return !!(user && user.email && adminEmails().indexOf(String(user.email).toLowerCase()) !== -1);
}

function clean(value, maxLen) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\u0000/g, '').trim().slice(0, maxLen || 2000);
}

// Only allow http(s) links (blocks javascript: and other unsafe URLs).
function safeUrl(value) {
  let v = clean(value, 500);
  if (!v) return '';
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v.replace(/^\/+/, '');
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch (e) { return ''; }
}

// Digits only, for wa.me links. Nigerian numbers like 0803... become 234803...
function normalizePhone(value) {
  let d = clean(value, 40).replace(/[^\d]/g, '');
  if (!d) return '';
  if (d.length === 11 && d[0] === '0') d = '234' + d.slice(1);
  return d.length >= 8 && d.length <= 15 ? d : '';
}

function ipHash(event) {
  const h = event.headers || {};
  const ip = h['x-nf-client-connection-ip'] || h['client-ip'] || (h['x-forwarded-for'] || '').split(',')[0] || 'unknown';
  return crypto.createHash('sha256').update('vendoor:' + ip.trim()).digest('hex').slice(0, 32);
}

const CATEGORIES = ['planning', 'catering', 'decor', 'photography', 'makeup', 'gele', 'hair', 'nails', 'lashes', 'fashion', 'tailors', 'cakes', 'venue', 'music', 'mc', 'drinks', 'rentals', 'transport', 'assistant', 'ushers', 'other'];

// Max size of a stored vendor photo (client resizes to ~480px JPEG, ~40-80KB).
const MAX_PHOTO_CHARS = 400000;

function validPhoto(dataUrl) {
  if (!dataUrl) return null;
  const s = String(dataUrl);
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return undefined;
  if (s.length > MAX_PHOTO_CHARS) return undefined;
  return s;
}

// Founding Vendor Membership: 12 months, capped at the first 50 businesses.
const FOUNDING_LIMIT = 50;
// Sponsored placements (Spotlight / Instagram) live at the same time.
const FEATURED_LIMIT = 5;
const STAT_KINDS = ['view', 'whatsapp', 'instagram', 'website'];

// Review verification states that count as a verified client.
const VERIFIED_STATES = ['confirmed', 'invited', 'client_match', 'verified'];
function newToken() { return crypto.randomBytes(18).toString('base64url'); }

module.exports = { VERIFIED_STATES, newToken, PUBLIC_CACHE, photoUrl, FEATURED_LIMIT, FOUNDING_LIMIT, STAT_KINDS, getDb, rowsOf, json, parseBody, currentUser, isAdmin, clean, safeUrl, normalizePhone, ipHash, CATEGORIES, validPhoto };
