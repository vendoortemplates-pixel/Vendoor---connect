// Runs every day at 10am Lagos time (see netlify.toml).
//   Every day: tells people when a vendor they recommended has joined.
//   Mondays:   sends the weekly "New on Vendoor Connect" email, if any vendors
//              joined since the last one.
const { getDb } = require('../lib/common');
const { matchReferrals, runDigest } = require('../lib/vendor-updates');

exports.handler = async () => {
  const db = getDb();
  const out = {};
  try { out.referralEmails = await matchReferrals(db); } catch (e) { console.error('matchReferrals', e); }
  if (new Date().getUTCDay() === 1) {
    try { out.digest = await runDigest(db); } catch (e) { console.error('runDigest', e); }
  }
  console.log('vendor-updates', JSON.stringify(out));
  return { statusCode: 200, body: JSON.stringify(out) };
};
