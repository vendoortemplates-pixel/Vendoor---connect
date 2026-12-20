// Runs every morning (see netlify.toml) for the vendor listing plan.
//   7 days before a listing's month ends:  reminder with a one-tap pay link
//   the day before:                        last reminder
//   the day it ends:                       "payment due", still listed for 7 days
//   7 days after it ends:                  listing paused (hidden, never deleted),
//                                          founding rate ended, one last email
// Nothing is ever charged automatically. Each email is sent once per month.
const { getDb, rowsOf } = require('../lib/common');
const { renewLink } = require('../lib/packages');
const { sendPackageEmail } = require('../lib/email');
const { PLAN, priceFor, foundingFor } = require('../lib/listing-plan');

const RANK = { soon: 1, last: 2, ended: 3, paused: 4 };
const DAY = 24 * 3600 * 1000;

function stageFor(until) {
  const left = (new Date(until).getTime() - Date.now()) / DAY;
  if (left > 7) return null;
  if (left > 1.5) return 'soon';
  if (left > 0) return 'last';
  if (left > -PLAN.graceDays) return 'ended';
  if (left > -(PLAN.graceDays + 3)) return 'paused';
  return null;
}

async function run() {
  const db = getDb();
  const sent = [];
  // Founding rates end for listings unpaid for more than the grace period.
  const lost = rowsOf(await db.sql`
    UPDATE listings SET membership = NULL, membership_until = NULL
    WHERE membership = 'founding' AND paid_until IS NOT NULL
      AND paid_until < NOW()::timestamp - (${String(PLAN.graceDays)} || ' days')::interval
    RETURNING id
  `).map(r => r.id);

  const due = rowsOf(await db.sql`
    SELECT l.id, l.business_name, l.vendor_email, l.paid_until, l.membership, l.membership_until, l.plan_reminded, l.status,
           (SELECT COUNT(*)::int FROM package_orders o WHERE o.listing_id = l.id) AS payments
    FROM listings l
    WHERE l.paid_until IS NOT NULL AND COALESCE(l.status, 'active') = 'active'
      AND l.paid_until < NOW()::timestamp + INTERVAL '7 days'
      AND l.paid_until > NOW()::timestamp - (${String(PLAN.graceDays + 3)} || ' days')::interval
  `);
  for (const l of due) {
    const stage = stageFor(l.paid_until);
    if (!stage) continue;
    const period = new Date(l.paid_until).toISOString().slice(0, 10);
    const [prevPeriod, prevStage] = String(l.plan_reminded || '').split(':');
    if (prevPeriod === period && RANK[prevStage] >= RANK[stage]) continue;
    const r = await sendPackageEmail(stage, {
      to: l.vendor_email, businessName: l.business_name, price: priceFor(l), founding: foundingFor(l), foundingEnding: !foundingFor(l) && l.membership === 'founding',
      lostFounding: lost.indexOf(l.id) !== -1, free: Number(l.payments) === 0,
      until: l.paid_until, hiddenOn: new Date(new Date(l.paid_until).getTime() + PLAN.graceDays * DAY),
      renewUrl: renewLink(l.id, 'listing')
    });
    if (!r.ok) { console.error('reminder failed', l.id, stage, r.error); continue; }
    await db.sql`UPDATE listings SET plan_reminded = ${period + ':' + stage} WHERE id = ${l.id}`;
    sent.push(l.id + ':' + stage);
  }
  return { sent, foundingEnded: lost };
}

exports.handler = async () => {
  try {
    const out = await run();
    console.log('package-reminders', JSON.stringify(out));
    return { statusCode: 200, body: JSON.stringify(out) };
  } catch (err) {
    console.error('package-reminders error:', err);
    return { statusCode: 500, body: 'error' };
  }
};
exports.run = run;
