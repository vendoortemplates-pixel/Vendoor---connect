// Runs every day at 10am Lagos time (see netlify.toml).
//   Every day: tells people when a vendor they recommended has joined.
//   Every day: publishes reviews clients wrote before their vendor joined, once
//              the vendor is listed (same name, Instagram or WhatsApp).
//   Mondays:   sends the weekly "New on Vendoor Connect" email, if any vendors
//              joined since the last one, and reminds vendors about live
//              reviews they haven't confirmed yet.
const { getDb } = require('../lib/common');
const { matchReferrals, runDigest } = require('../lib/vendor-updates');
const { matchHeldReviews } = require('../lib/review-publish');
const { runVendorReminders } = require('../lib/review-reminders');

exports.handler = async () => {
  const db = getDb();
  const out = {};
  try { out.referralEmails = await matchReferrals(db); } catch (e) { console.error('matchReferrals', e); }
  try { out.heldReviewsPublished = await matchHeldReviews(db); } catch (e) { console.error('matchHeldReviews', e); }
  if (new Date().getUTCDay() === 1) {
    try { out.digest = await runDigest(db); } catch (e) { console.error('runDigest', e); }
    try { out.vendorReminders = await runVendorReminders(db); } catch (e) { console.error('runVendorReminders', e); }
  }
  console.log('vendor-updates', JSON.stringify(out));
  return { statusCode: 200, body: JSON.stringify(out) };
};
