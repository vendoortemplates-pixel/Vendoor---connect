// Public: submit a review. Every review names a real event. It goes live as
// soon as the reviewer clicks the confirm link in their email AND it passes the
// automatic checks (netlify/lib/review-checks.js). Flagged reviews wait for the
// owner. Vendor reviews go live before the vendor confirms; the Verified client
// badge is added once they confirm (or the owner verifies the event).
//
//   Vendor reviews: only for vendors listed on Vendoor Connect. The reviewer
//   gives the event details, and once live the vendor is asked to confirm the
//   event (or follow up with the client). Vendors can't hide a review.
//
//   Review links (?code=...): sent by a vendor or by us for one client and one
//   event, so the review arrives already verified. If the reviewer uses the
//   same email the link was sent to, there's no email step.
//
//   Vendors not listed yet (unlisted: true): the review is kept after the email
//   confirm and published automatically when the vendor joins (review-publish.js).
//
//   Reviews of Vendoor Connect: only from people we've served. The email must
//   match an order, a liaison request or a custom planner request, or the
//   reviewer gives their order reference, or uses a review link we sent.
//
// Spam protection: hidden honeypot field, length limits, max 5 reviews per
// visitor per day, and one review per email per vendor.
const { getDb, rowsOf, json, parseBody, clean, ipHash, normalizePhone, newToken, CATEGORIES } = require('../lib/common');
const { sendReviewerEmail } = require('../lib/email');
const { reviewFlags } = require('../lib/review-checks');
const { finishConfirmedReview } = require('../lib/review-publish');
const { addSubscriber } = require('../lib/vendor-updates');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  const data = parseBody(event);
  if (!data) return json(400, { error: 'Invalid request.' });

  // Bots fill every field; humans never see this one.
  if (data.website) return json(200, { ok: true, status: 'awaiting_email' });

  const code = clean(data.code, 80);
  let isPlatform = data.reviewType === 'platform';
  const reviewerName = clean(data.reviewerName, 80);
  const reviewerEmail = clean(data.reviewerEmail, 160).toLowerCase();
  const reviewerPhone = normalizePhone ? normalizePhone(data.reviewerPhone) : clean(data.reviewerPhone, 40);
  const rating = parseInt(data.rating, 10);
  const reviewText = clean(data.reviewText, 2000);
  let eventType = clean(data.eventType, 60) || null;
  let eventDate = clean(data.eventDate, 40) || null;
  let eventArea = clean(data.eventArea, 80) || null;
  let service = clean(data.serviceProvided, 120) || null;
  const orderRef = clean(data.orderReference, 60).toUpperCase() || null;

  if (!reviewerName || !reviewText || !(rating >= 1 && rating <= 5)) {
    return json(400, { error: 'Please fill in your name, a star rating and your review.' });
  }
  if (!EMAIL_RE.test(reviewerEmail)) {
    return json(400, { error: 'Please enter a valid email address. It is never shown publicly.' });
  }
  if (reviewText.length < 20) {
    return json(400, { error: 'Please write a little more about your experience (at least 20 characters).' });
  }

  try {
    const db = getDb();
    const ip = ipHash(event);

    const recent = rowsOf(await db.sql`
      SELECT COUNT(*)::int AS n FROM reviews WHERE ip_hash = ${ip} AND created_at > NOW() - INTERVAL '1 day'
    `);
    if (recent.length && Number(recent[0].n) >= 5) {
      return json(429, { error: 'You have submitted several reviews today. Please try again tomorrow.' });
    }

    let vendorId = null, vendorName = 'Vendoor Connect', vendorCategory = null, vendorEmail = null;
    let verification = null, invite = null;

    // 1. A review link: the event is already known and verified.
    if (code) {
      invite = rowsOf(await db.sql`SELECT * FROM review_invites WHERE token = ${code}`)[0];
      if (!invite) return json(400, { error: 'This review link is not valid. Please check the link in your email.' });
      if (invite.used_at) return json(409, { error: 'This review link has already been used. Thank you for your review!' });
      isPlatform = invite.review_type === 'platform';
      eventType = invite.event_type || eventType;
      eventDate = invite.event_date || eventDate;
      eventArea = invite.event_area || eventArea;
      service = invite.service_provided || service;
      verification = 'invited';
      if (!isPlatform) {
        const l = rowsOf(await db.sql`SELECT id, business_name, category, vendor_email FROM listings WHERE id = ${invite.listing_id}`)[0];
        if (!l) return json(400, { error: 'This vendor is no longer listed on Vendoor Connect.' });
        vendorId = l.id; vendorName = l.business_name; vendorCategory = l.category; vendorEmail = l.vendor_email;
      }
    } else if (isPlatform) {
      // 2. A review of Vendoor Connect: only from people we've actually served.
      const m = rowsOf(await db.sql`
        SELECT
          (SELECT COUNT(*)::int FROM orders WHERE LOWER(email) = ${reviewerEmail}) AS orders,
          (SELECT COUNT(*)::int FROM orders WHERE ${orderRef}::text IS NOT NULL AND UPPER(reference) = ${orderRef}) AS by_ref,
          (SELECT COUNT(*)::int FROM liaison_requests WHERE LOWER(email) = ${reviewerEmail}) AS liaison,
          (SELECT COUNT(*)::int FROM messages WHERE kind = 'custom' AND LOWER(email) = ${reviewerEmail}) AS custom,
          (SELECT COUNT(*)::int FROM listings WHERE LOWER(vendor_email) = ${reviewerEmail}) AS vendor
      `)[0] || {};
      const found = Number(m.orders) + Number(m.by_ref) + Number(m.liaison) + Number(m.custom) + Number(m.vendor);
      if (!found) {
        return json(403, { error: 'We couldn\'t find an order, booking or request with this email. Use the email you used with us, add your order reference (it starts with VC-), or use the review link we sent you.', needsReference: true });
      }
      verification = 'client_match';
    } else if (data.unlisted === true) {
      // 3. A vendor who isn't listed yet: kept until they join.
      vendorName = clean(data.unlistedName, 120);
      vendorCategory = CATEGORIES.indexOf(data.unlistedCategory) !== -1 ? data.unlistedCategory : 'other';
      if (vendorName.length < 2) return json(400, { error: 'Please add the vendor\'s business name.' });
      if (rowsOf(await db.sql`SELECT id FROM listings WHERE LOWER(TRIM(business_name)) = LOWER(${vendorName}) AND COALESCE(status, 'active') = 'active'`).length) {
        return json(400, { error: 'This vendor is already listed. Please choose them from the list instead.' });
      }
      if (!eventType || !eventDate || !eventArea || !service) {
        return json(400, { error: 'Please add your event details: the type of event, when it was, where it was, and what the vendor provided.' });
      }
      if (!reviewerPhone) {
        return json(400, { error: 'Please add a WhatsApp or phone number. It stays private and is only used to confirm your event.' });
      }
      verification = 'awaiting_vendor';
    } else {
      // 4. A review of a listed vendor, with the event details.
      const vendorIdIn = parseInt(data.vendorId, 10) || null;
      if (!vendorIdIn) return json(400, { error: 'Please choose the vendor you are reviewing. Only vendors listed on Vendoor Connect can be reviewed.' });
      const l = rowsOf(await db.sql`SELECT id, business_name, category, vendor_email FROM listings WHERE id = ${vendorIdIn} AND COALESCE(status, 'active') = 'active'`)[0];
      if (!l) return json(400, { error: 'This vendor is not listed on Vendoor Connect, so it can\'t be reviewed yet.' });
      vendorId = l.id; vendorName = l.business_name; vendorCategory = l.category; vendorEmail = l.vendor_email;
      if (!eventType || !eventDate || !eventArea || !service) {
        return json(400, { error: 'Please add your event details: the type of event, when it was, where it was, and what the vendor provided.' });
      }
      if (!reviewerPhone) {
        return json(400, { error: 'Please add a WhatsApp or phone number. It stays private and is only used to confirm your event.' });
      }
      verification = 'awaiting_vendor';
    }

    const dupe = rowsOf(await db.sql`
      SELECT * FROM reviews
      WHERE reviewer_email = ${reviewerEmail} AND LOWER(TRIM(vendor_name)) = LOWER(${vendorName})
        AND review_type = ${isPlatform ? 'platform' : 'vendor'} AND status <> 'rejected'
        AND (${eventDate}::text IS NULL OR COALESCE(event_date, '') = ${eventDate || ''})
      LIMIT 1
    `);
    if (dupe.length) {
      // Never confirmed last time: send the confirm link again instead of blocking them.
      if (dupe[0].status === 'awaiting_email' && dupe[0].email_token) {
        await sendReviewerEmail('confirm', dupe[0]).catch(() => {});
        return json(200, { ok: true, status: 'awaiting_email', resent: true, verification: dupe[0].verification });
      }
      return json(409, { error: isPlatform ? 'You have already reviewed Vendoor Connect. Thank you!' : 'You have already reviewed this vendor for this event. Thank you!' });
    }

    const token = newToken();
    const saved = rowsOf(await db.sql`
      INSERT INTO reviews (vendor_name, vendor_category, vendor_id, reviewer_name, reviewer_email, reviewer_phone,
                           rating, review_text, event_type, event_date, event_area, service_provided, order_reference,
                           verification, invite_id, verified_at, ip_hash, status, review_type, email_token, unlisted_contact)
      VALUES (${vendorName}, ${vendorCategory}, ${vendorId}, ${reviewerName}, ${reviewerEmail}, ${reviewerPhone || null},
              ${rating}, ${reviewText}, ${eventType}, ${eventDate}, ${eventArea}, ${service}, ${orderRef},
              ${verification}, ${invite ? invite.id : null},
              CASE WHEN ${verification} = 'awaiting_vendor' THEN NULL ELSE NOW() END,
              ${ip}, 'awaiting_email', ${isPlatform ? 'platform' : 'vendor'}, ${token},
              ${data.unlisted === true ? (clean(data.unlistedContact, 160) || null) : null})
      RETURNING *
    `)[0];
    const flags = await reviewFlags(db, rowsOf, saved, vendorEmail).catch(() => []);
    if (flags.length) {
      await db.sql`UPDATE reviews SET auto_flags = ${flags.join(',')} WHERE id = ${saved.id}`;
      saved.auto_flags = flags.join(',');
    }
    if (invite) await db.sql`UPDATE review_invites SET used_at = NOW(), review_id = ${saved.id} WHERE id = ${invite.id}`;
    if (data.subscribe === true) await addSubscriber(db, { email: reviewerEmail, name: reviewerName, source: 'review' }).catch(() => {});

    // A review link sent to this exact email already proves who they are.
    if (invite && String(invite.client_email || '').toLowerCase() === reviewerEmail) {
      const out = await finishConfirmedReview(db, saved);
      return json(200, { ok: true, status: out.status, verification });
    }
    const sent = await sendReviewerEmail('confirm', saved).catch(e => { console.error('review confirm email', e); return { ok: false }; });
    return json(200, { ok: true, status: 'awaiting_email', emailed: !!(sent && sent.ok), verification });
  } catch (err) {
    console.error('submit-review error:', err);
    return json(500, { error: 'Something went wrong submitting your review. Please try again.' });
  }
};
