-- One listing plan. paid_until = the last moment a listing is paid (or free) for.
-- A listing shows in the directory until 7 days after paid_until.
-- membership = 'founding' now means the founding rate is locked in.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS paid_until TIMESTAMP;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS plan_reminded TEXT;
-- Listings that already exist get the free launch period.
UPDATE listings SET paid_until = TIMESTAMP '2027-02-28 22:59:59' WHERE paid_until IS NULL AND NOW()::timestamp < TIMESTAMP '2027-02-28 22:59:59';
-- The first 50 listings created before 31 January 2027 are founding vendors.
UPDATE listings SET membership = 'founding', membership_until = NULL
WHERE NOW()::timestamp < TIMESTAMP '2027-01-31 22:59:59'
  AND id IN (SELECT id FROM listings ORDER BY created_at LIMIT 50);
