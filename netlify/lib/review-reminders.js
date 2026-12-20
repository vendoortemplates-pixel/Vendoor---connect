// Weekly (Mondays): reminds each vendor about live reviews they haven't
// confirmed yet. Only reviews live for at least 3 days; at most 4 reminders per
// review (about a month), then it simply stays without the badge.
const { rowsOf } = require('./common');
const { sendVendorReminder } = require('./email');

async function runVendorReminders(db) {
  const rows = rowsOf(await db.sql`
    SELECT r.id, r.reviewer_name, r.rating, r.event_type, r.event_date, r.event_area,
           l.id AS listing_id, l.business_name, l.vendor_email
    FROM reviews r JOIN listings l ON l.id = r.vendor_id
    WHERE r.status = 'approved' AND r.verification IN ('awaiting_vendor', 'follow_up')
      AND COALESCE(r.review_type, 'vendor') = 'vendor' AND NOT COALESCE(r.dispute_hidden, FALSE)
      AND r.disputed_at IS NULL
      AND COALESCE(r.published_at, r.created_at) < NOW() - INTERVAL '3 days'
      AND COALESCE(r.vendor_reminders, 0) < 4
      AND (r.vendor_reminded_at IS NULL OR r.vendor_reminded_at < NOW() - INTERVAL '6 days')
    ORDER BY l.id, r.published_at DESC
  `);
  const byListing = {};
  rows.forEach(r => { (byListing[r.listing_id] = byListing[r.listing_id] || []).push(r); });
  let sent = 0;
  for (const id of Object.keys(byListing)) {
    const list = byListing[id];
    const out = await sendVendorReminder(list[0].vendor_email, list[0].business_name, list).catch(() => ({ ok: false }));
    if (out && out.ok) {
      const ids = list.map(r => r.id);
      await db.sql`UPDATE reviews SET vendor_reminded_at = NOW(), vendor_reminders = COALESCE(vendor_reminders, 0) + 1 WHERE id = ANY(${ids})`;
      sent++;
    }
  }
  return sent;
}
module.exports = { runVendorReminders };
