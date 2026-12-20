-- Reviews go live after the reviewer confirms their email and the automatic
-- checks pass. Flagged reviews wait for the admin. Structured vendor disputes.
--   status: awaiting_email | pending (flagged, admin decides) | approved | rejected
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS email_token TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMP;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS auto_flags TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS published_at TIMESTAMP;
-- dispute_reason_code: not_client | not_eligible | breaks_policy
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_reason_code TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_hidden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS proof_requested_at TIMESTAMP;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS proof_due_at TIMESTAMP;
-- dispute_outcome: kept | removed
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS dispute_outcome TEXT;
UPDATE reviews SET published_at = COALESCE(moderated_at, created_at) WHERE status = 'approved' AND published_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_reviews_email_token ON reviews (email_token);
