// The vendor listing plan (rules live in catalog.js, VENDOOR.LISTING).
//
//   paid_until   the last moment the listing is free or paid for
//   membership   'founding' = the founding rate is locked in
//
// A listing is live in the directory until graceDays after paid_until.
// After that it is paused (hidden, never deleted) and a founding rate is lost.
// Every SQL query that shows listings to the public uses the same condition:
//   paid_until IS NOT NULL AND paid_until > NOW() - INTERVAL '7 days'
const VENDOOR = require('../../catalog.js');
const PLAN = VENDOOR.LISTING;
const DAY = 24 * 3600 * 1000;
// Plain text timestamps (UTC), so no driver ever shifts them by a time zone.
const FREE_UNTIL = PLAN.freeUntil.replace('T', ' ').replace('Z', '');
const FOUNDING_CLOSES = PLAN.foundingCloses.replace('T', ' ').replace('Z', '');

// The founding rate runs until PLAN.foundingEnds (31 Dec 2027); after that every
// listing pays the standard rate of that time. The Founding Vendor badge stays.
function foundingRateOpen() { return !PLAN.foundingEnds || Date.now() < new Date(PLAN.foundingEnds).getTime(); }
function hasFoundingBadge(l) { return l && l.membership === 'founding' && (!l.membership_until || new Date(l.membership_until) > new Date()); }
function isFounding(l) { return hasFoundingBadge(l) && foundingRateOpen(); }
// The month being paid for starts at the current due date if it hasn't passed by
// more than the grace days, otherwise today. Founding price only for months that
// start before the founding rate ends (so a December payment for January 2028
// is already at the standard rate).
function periodStart(l) {
  const until = l && l.paid_until ? new Date(l.paid_until).getTime() : 0;
  return until && until > Date.now() - PLAN.graceDays * DAY ? until : Date.now();
}
function foundingFor(l) {
  return hasFoundingBadge(l) && (!PLAN.foundingEnds || periodStart(l) < new Date(PLAN.foundingEnds).getTime());
}
function priceFor(l) { return foundingFor(l) ? PLAN.foundingPrice : PLAN.standardPrice; }

// What the vendor sees on their dashboard.
function stateOf(l, hasPaid) {
  const now = Date.now();
  const until = l.paid_until ? new Date(l.paid_until).getTime() : null;
  const freeUntil = new Date(PLAN.freeUntil).getTime();
  let status;
  if (!until) status = 'unpaid';
  else if (until > now) status = (!hasPaid && Math.abs(until - freeUntil) < DAY) ? 'free' : 'active';
  else if (until + PLAN.graceDays * DAY > now) status = 'grace';
  else status = 'paused';
  return {
    status, founding: isFounding(l), price: priceFor(l), until: l.paid_until || null,
    hiddenOn: until ? new Date(until + PLAN.graceDays * DAY).toISOString() : null
  };
}

// New listings: free until the end of February 2027 while that lasts, and a
// founding spot while the window is open and spots are left.
async function setUpNewListing(db, listingId) {
  await db.sql`
    UPDATE listings SET
      paid_until = CASE WHEN NOW()::timestamp < ${FREE_UNTIL}::timestamp THEN ${FREE_UNTIL}::timestamp ELSE NULL END,
      membership = CASE WHEN NOW()::timestamp < ${FOUNDING_CLOSES}::timestamp
                         AND (SELECT COUNT(*) FROM listings WHERE membership = 'founding') < ${PLAN.foundingLimit}
                    THEN 'founding' ELSE membership END,
      membership_until = NULL
    WHERE id = ${listingId}
  `;
}

module.exports = { FREE_UNTIL, FOUNDING_CLOSES, PLAN, isFounding, foundingFor, hasFoundingBadge, foundingRateOpen, priceFor, stateOf, setUpNewListing };
