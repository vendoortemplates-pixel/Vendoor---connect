// Admin only (the site owner's Netlify Identity account — see ADMIN_EMAILS in
// netlify/lib/common.js). Powers admin.html.
//   GET  ?view=summary | reviews&status=pending|approved|rejected | orders | listings
//   POST { action: 'approve'|'reject'|'delete', reviewId }
//   POST { action: 'hide'|'show', listingId }
//   POST { action: 'resend-email', reference }
//   POST { action: 'founding-on'|'founding-off'|'add-month', listingId }
//   POST { action: 'inquiry-status', inquiryId, status }
//   POST { action: 'dispute-hide'|'dispute-show', reviewId }        hide a review while its dispute is checked
//   POST { action: 'request-proof', reviewId, note }                  ask both sides for proof within 10 days
//   POST { action: 'resolve-dispute', reviewId, outcome: 'keep'|'remove', note }
//   POST { action: 'mark-verified', reviewId }  (owner checked the event herself)
//   GET ?view=liaison; POST { action: 'liaison-status', requestId, status }
const { getDb, rowsOf, json, parseBody, currentUser, isAdmin, FOUNDING_LIMIT } = require('../lib/common');
const { sendOrderEmail, sendReviewerEmail, sendVendorDisputeEmail } = require('../lib/email');
const { announcePublished, linkHeldReview } = require('../lib/review-publish');
const { emailBackup } = require('../lib/backup');
const { runDigest, matchReferrals } = require('../lib/vendor-updates');

exports.handler = async (event, context) => {
  const user = currentUser(context);
  if (!user) return json(401, { error: 'Please log in.' });
  if (!isAdmin(user)) return json(403, { error: 'This account does not have admin access.' });
  const db = getDb();

  try {
    if (event.httpMethod === 'GET') {
      const p = event.queryStringParameters || {};
      const view = p.view || 'summary';

      if (view === 'summary') {
        const r = rowsOf(await db.sql`
          SELECT
            (SELECT COUNT(*)::int FROM reviews WHERE status = 'pending') AS pending_reviews,
            (SELECT COUNT(*)::int FROM reviews WHERE status = 'awaiting_email') AS awaiting_email_reviews,
            (SELECT COUNT(*)::int FROM reviews WHERE status = 'held_unlisted') AS held_unlisted_reviews,
            (SELECT COUNT(*)::int FROM reviews WHERE status = 'approved') AS approved_reviews,
            (SELECT COUNT(*)::int FROM listings) AS listings,
            (SELECT COUNT(*)::int FROM orders) AS orders,
            ((SELECT COALESCE(SUM(amount_kobo), 0)::bigint FROM orders) + (SELECT COALESCE(SUM(amount_kobo), 0)::bigint FROM package_orders)) AS revenue_kobo,
            (SELECT COUNT(*)::int FROM package_orders) AS package_orders,
            (SELECT COUNT(*)::int FROM membership_inquiries WHERE status = 'new') AS new_inquiries,
            (SELECT COUNT(*)::int FROM listings WHERE membership = 'founding') AS founding_members,
            (SELECT COUNT(*)::int FROM listings WHERE COALESCE(status, 'active') = 'active' AND (paid_until IS NULL OR paid_until < NOW()::timestamp - INTERVAL '7 days')) AS featured_now,
            (SELECT COUNT(*)::int FROM liaison_requests WHERE status = 'new') AS new_liaison,
            (SELECT COUNT(*)::int FROM messages WHERE status = 'new') AS new_messages,
            (SELECT COUNT(*)::int FROM reviews WHERE status = 'approved' AND disputed_at IS NOT NULL AND dispute_resolved_at IS NULL) AS open_disputes,
            (SELECT COUNT(*)::int FROM subscribers WHERE unsubscribed_at IS NULL) AS subscribers,
            (SELECT COUNT(*)::int FROM listings WHERE COALESCE(status, 'active') = 'active'
               AND created_at > COALESCE((SELECT MAX(sent_at) FROM digest_runs), NOW() - INTERVAL '7 days')) AS vendors_for_digest
        `)[0];
        const lastRun = rowsOf(await db.sql`SELECT sent_at, recipients FROM digest_runs ORDER BY sent_at DESC LIMIT 1`)[0];
        Object.keys(r).forEach(k => { r[k] = Number(r[k]); });
        r.last_digest_at = lastRun ? lastRun.sent_at : null;
        r.last_digest_recipients = lastRun ? Number(lastRun.recipients) : 0;
        return json(200, { summary: r });
      }
      if (view === 'reviews') {
        const status = ['pending', 'approved', 'rejected', 'disputed', 'held_unlisted'].indexOf(p.status) !== -1 ? p.status : 'pending';
        const rows = rowsOf(await db.sql`
          SELECT id, vendor_name, vendor_category, vendor_id, reviewer_name, reviewer_email, rating,
                 review_text, event_type, vendor_reply, status, COALESCE(review_type, 'vendor') AS review_type, created_at,
                 dispute_reason, disputed_at, dispute_resolved_at, info_requested_at, info_note,
                 event_date, event_area, service_provided, reviewer_phone, order_reference, verification,
                 vendor_asked_at, vendor_responded_at, vendor_response_note, verified_at,
                 auto_flags, email_confirmed_at, published_at, dispute_reason_code, dispute_hidden,
                 proof_requested_at, proof_due_at, dispute_outcome, unlisted_contact, held_at
          FROM reviews
          WHERE (${status} = 'disputed' AND status = 'approved' AND disputed_at IS NOT NULL AND dispute_resolved_at IS NULL) OR (${status} <> 'disputed' AND status = ${status})
          ORDER BY created_at DESC LIMIT 300
        `);
        return json(200, { reviews: rows });
      }
      if (view === 'orders') {
        const rows = rowsOf(await db.sql`
          SELECT id, reference, product_slug, template_name, email, amount_kobo, currency, paid_at,
                 download_count, email_sent_at, email_had_file, created_at
          FROM orders ORDER BY created_at DESC LIMIT 500
        `);
        const packages = rowsOf(await db.sql`
          SELECT p.reference, p.package, p.email, p.amount_kobo, p.paid_at, p.active_until, p.created_at, l.business_name
          FROM package_orders p LEFT JOIN listings l ON l.id = p.listing_id
          ORDER BY p.created_at DESC LIMIT 500
        `);
        return json(200, { orders: rows, packages });
      }
      if (view === 'listings') {
        const rows = rowsOf(await db.sql`
          SELECT l.id, l.business_name, l.category, l.city, l.vendor_email, COALESCE(l.status, 'active') AS status, l.created_at,
                 l.membership, l.membership_until, l.featured_until, l.paid_until,
                 (SELECT COUNT(*)::int FROM package_orders o WHERE o.listing_id = l.id) AS payments,
                 (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind = 'view' AND day > CURRENT_DATE - 30) AS views_30d,
                 (SELECT COALESCE(SUM(count), 0)::int FROM listing_stats WHERE listing_id = l.id AND kind <> 'view' AND day > CURRENT_DATE - 30) AS clicks_30d
          FROM listings l ORDER BY l.created_at DESC LIMIT 500
        `);
        return json(200, { listings: rows });
      }
      if (view === 'inquiries') {
        const rows = rowsOf(await db.sql`
          SELECT i.*, l.business_name AS listing_name FROM membership_inquiries i
          LEFT JOIN listings l ON l.id = i.listing_id
          ORDER BY (i.status = 'new') DESC, i.created_at DESC LIMIT 300
        `);
        return json(200, { inquiries: rows });
      }
      if (view === 'visitors') {
        const days = [7, 30, 90].indexOf(parseInt(p.days, 10)) !== -1 ? parseInt(p.days, 10) : 30;
        const since = String(days - 1);
        const daily = rowsOf(await db.sql`
          SELECT d.day::text AS day,
                 COALESCE((SELECT SUM(count) FROM site_views v WHERE v.day = d.day), 0)::int AS views,
                 COALESCE((SELECT COUNT(*) FROM site_visitors s WHERE s.day = d.day), 0)::int AS visitors
          FROM generate_series(CURRENT_DATE - (${since})::int, CURRENT_DATE, interval '1 day') AS d(day)
          ORDER BY d.day
        `);
        const top = async (col) => rowsOf(await db.sql`
          SELECT CASE WHEN ${col} = 'path' THEN path WHEN ${col} = 'source' THEN source ELSE country END AS name, SUM(count)::int AS views
          FROM site_views WHERE day >= CURRENT_DATE - (${since})::int
          GROUP BY 1 ORDER BY 2 DESC LIMIT 12
        `);
        return json(200, { days, daily, pages: await top('path'), sources: await top('source'), countries: await top('country') });
      }
      if (view === 'messages') {
        const rows = rowsOf(await db.sql`
          SELECT id, kind, name, email, phone, subject, details, message, status, created_at FROM messages
          ORDER BY (status = 'new') DESC, created_at DESC LIMIT 300
        `);
        return json(200, { messages: rows });
      }
      if (view === 'liaison') {
        const rows = rowsOf(await db.sql`
          SELECT * FROM liaison_requests ORDER BY (status = 'new') DESC, created_at DESC LIMIT 300
        `);
        return json(200, { requests: rows });
      }
      return json(400, { error: 'Unknown view.' });
    }

    if (event.httpMethod === 'POST') {
      const data = parseBody(event);
      if (!data) return json(400, { error: 'Invalid request.' });
      const reviewId = parseInt(data.reviewId, 10);
      const listingId = parseInt(data.listingId, 10);

      if (reviewId && (data.action === 'approve' || data.action === 'reject')) {
        const status = data.action === 'approve' ? 'approved' : 'rejected';
        const r = rowsOf(await db.sql`
          UPDATE reviews SET status = ${status}, moderated_at = NOW(),
                 published_at = CASE WHEN ${status} = 'approved' THEN COALESCE(published_at, NOW()) ELSE published_at END
          WHERE id = ${reviewId} RETURNING *
        `)[0];
        let emailed = false;
        // Tell the reviewer (and the vendor) once, the first time it goes live.
        if (r && status === 'approved') emailed = (await announcePublished(db, r)).emailed;
        return json(200, { ok: true, emailed });
      }
      if (reviewId && data.action === 'ask-info') {
        const note = String(data.note || '').trim().slice(0, 1500);
        if (note.length < 5) return json(400, { error: 'Write the question you want to ask the reviewer.' });
        const r = rowsOf(await db.sql`SELECT * FROM reviews WHERE id = ${reviewId}`)[0];
        if (!r) return json(404, { error: 'Review not found.' });
        const out = await sendReviewerEmail('info', r, note);
        if (!out.ok) return json(500, { error: 'The email could not be sent. Please try again.' });
        await db.sql`UPDATE reviews SET info_requested_at = NOW(), info_note = ${note} WHERE id = ${reviewId}`;
        return json(200, { ok: true });
      }
      if (data.action === 'backup-now') {
        const out = await emailBackup(db, user.email);
        return out.ok ? json(200, { ok: true }) : json(500, { error: 'The backup email could not be sent. Please try again.' });
      }
      if (data.action === 'digest-preview') {
        const out = await runDigest(db, { previewTo: user.email });
        return json(200, out);
      }
      if (data.action === 'digest-send-now') {
        await matchReferrals(db).catch(() => {});
        const out = await runDigest(db);
        return json(200, out);
      }
      if (reviewId && data.action === 'mark-verified') {
        // The owner has checked the event herself (proof, a call, a WhatsApp chat).
        await db.sql`UPDATE reviews SET verification = 'verified', verified_at = NOW() WHERE id = ${reviewId}`;
        return json(200, { ok: true });
      }
      if (reviewId && data.action === 'delete') {
        await db.sql`DELETE FROM reviews WHERE id = ${reviewId}`;
        return json(200, { ok: true });
      }
      if (data.action === 'resend-email' && data.reference) {
        const o = rowsOf(await db.sql`SELECT * FROM orders WHERE reference = ${String(data.reference)}`)[0];
        if (!o) return json(404, { error: 'Order not found.' });
        const r = await sendOrderEmail(o, true);
        if (!r.ok) return json(500, { error: r.error || 'Email could not be sent.' });
        return json(200, { ok: true, hasFile: r.hasFile });
      }
      if (listingId && (data.action === 'hide' || data.action === 'show')) {
        const status = data.action === 'hide' ? 'hidden' : 'active';
        await db.sql`UPDATE listings SET status = ${status} WHERE id = ${listingId}`;
        return json(200, { ok: true });
      }
      if (listingId && data.action === 'founding-on') {
        const n = rowsOf(await db.sql`SELECT COUNT(*)::int AS n FROM listings WHERE membership = 'founding' AND (membership_until IS NULL OR membership_until > NOW()) AND id <> ${listingId}`)[0];
        if (Number(n.n) >= FOUNDING_LIMIT) return json(400, { error: 'All ' + FOUNDING_LIMIT + ' founding spots are taken.' });
        await db.sql`UPDATE listings SET membership = 'founding', membership_reminded = NULL, membership_until = NULL WHERE id = ${listingId}`;
        return json(200, { ok: true });
      }
      if (listingId && data.action === 'add-month') {
        // For a payment made outside the site (e.g. a direct bank transfer).
        await db.sql`
          UPDATE listings SET plan_reminded = NULL,
            paid_until = GREATEST(COALESCE(paid_until, NOW()::timestamp), NOW()::timestamp) + INTERVAL '1 month'
          WHERE id = ${listingId}`;
        return json(200, { ok: true });
      }
      if (listingId && data.action === 'founding-off') {
        await db.sql`UPDATE listings SET membership = NULL, membership_until = NULL WHERE id = ${listingId}`;
        return json(200, { ok: true });
      }
      if (listingId && data.action === 'feature') {
        const days = Math.min(Math.max(parseInt(data.days, 10) || 30, 1), 366);
        await db.sql`
          UPDATE listings SET featured_reminded = NULL, featured_until = GREATEST(COALESCE(featured_until, NOW()), NOW()) + (${days} || ' days')::interval
          WHERE id = ${listingId}
        `;
        return json(200, { ok: true });
      }
      if (listingId && data.action === 'unfeature') {
        await db.sql`UPDATE listings SET featured_until = NULL WHERE id = ${listingId}`;
        return json(200, { ok: true });
      }
      if (data.action === 'inquiry-status') {
        const inquiryId = parseInt(data.inquiryId, 10);
        const st = ['new', 'contacted', 'active', 'closed'].indexOf(data.status) !== -1 ? data.status : null;
        if (!inquiryId || !st) return json(400, { error: 'Invalid enquiry update.' });
        await db.sql`UPDATE membership_inquiries SET status = ${st} WHERE id = ${inquiryId}`;
        return json(200, { ok: true });
      }
      if (data.action === 'liaison-status') {
        const rid = parseInt(data.requestId, 10);
        const st = ['new', 'contacted', 'booked', 'closed'].indexOf(data.status) !== -1 ? data.status : null;
        if (!rid || !st) return json(400, { error: 'Invalid update.' });
        await db.sql`UPDATE liaison_requests SET status = ${st} WHERE id = ${rid}`;
        return json(200, { ok: true });
      }
      if (data.action === 'message-status') {
        const mid = parseInt(data.messageId, 10);
        const st = ['new', 'replied', 'closed'].indexOf(data.status) !== -1 ? data.status : null;
        if (!mid || !st) return json(400, { error: 'Invalid update.' });
        await db.sql`UPDATE messages SET status = ${st} WHERE id = ${mid}`;
        return json(200, { ok: true });
      }
      if (reviewId && data.action === 'link-listing') {
        const l = rowsOf(await db.sql`SELECT id, business_name, category FROM listings WHERE id = ${listingId}`)[0];
        if (!l) return json(404, { error: 'Choose the vendor to link this review to.' });
        const out = await linkHeldReview(db, reviewId, l);
        if (!out) return json(409, { error: 'This review is no longer waiting for a vendor.' });
        return json(200, { ok: true, status: out.status });
      }
      if (reviewId && (data.action === 'dispute-hide' || data.action === 'dispute-show')) {
        const hide = data.action === 'dispute-hide';
        await db.sql`UPDATE reviews SET dispute_hidden = ${hide} WHERE id = ${reviewId}`;
        return json(200, { ok: true, hidden: hide });
      }
      if (reviewId && data.action === 'request-proof') {
        const note = String(data.note || '').trim().slice(0, 1500);
        const r = rowsOf(await db.sql`
          UPDATE reviews SET proof_requested_at = NOW(), proof_due_at = NOW() + INTERVAL '10 days'
          WHERE id = ${reviewId} AND disputed_at IS NOT NULL RETURNING *
        `)[0];
        if (!r) return json(404, { error: 'Dispute not found.' });
        const l = r.vendor_id ? rowsOf(await db.sql`SELECT vendor_email FROM listings WHERE id = ${r.vendor_id}`)[0] : null;
        const [a, b] = await Promise.all([
          sendReviewerEmail('proof', r, note).catch(() => ({ ok: false })),
          l ? sendVendorDisputeEmail(l.vendor_email, r, 'proof', note).catch(() => ({ ok: false })) : { ok: false }
        ]);
        return json(200, { ok: true, reviewerEmailed: !!(a && a.ok), vendorEmailed: !!(b && b.ok), dueAt: r.proof_due_at });
      }
      if (reviewId && data.action === 'resolve-dispute') {
        const outcome = data.outcome === 'remove' ? 'removed' : 'kept';
        const note = String(data.note || '').trim().slice(0, 1000);
        const r = rowsOf(await db.sql`
          UPDATE reviews SET dispute_resolved_at = NOW(), dispute_outcome = ${outcome}, dispute_hidden = FALSE,
                 status = CASE WHEN ${outcome} = 'removed' THEN 'rejected' ELSE status END,
                 moderated_at = CASE WHEN ${outcome} = 'removed' THEN NOW() ELSE moderated_at END
          WHERE id = ${reviewId} RETURNING *
        `)[0];
        if (!r) return json(404, { error: 'Review not found.' });
        if (r.disputed_at) {
          const l = r.vendor_id ? rowsOf(await db.sql`SELECT vendor_email FROM listings WHERE id = ${r.vendor_id}`)[0] : null;
          await Promise.all([
            sendReviewerEmail(outcome, r, outcome === 'removed' ? note : '').catch(() => {}),
            l ? sendVendorDisputeEmail(l.vendor_email, r, outcome).catch(() => {}) : null
          ]);
        }
        return json(200, { ok: true, outcome });
      }
      return json(400, { error: 'Unknown action.' });
    }

    return json(405, { error: 'Method Not Allowed' });
  } catch (err) {
    console.error('admin error:', err);
    return json(500, { error: 'Something went wrong on the server.' });
  }
};
