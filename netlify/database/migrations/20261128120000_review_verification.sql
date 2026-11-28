-- Verified reviews. Every new review is tied to a real event.
--   verification: awaiting_vendor | confirmed | follow_up | invited | client_match | verified | NULL (older reviews)
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS event_date TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS event_area TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS service_provided TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS reviewer_phone TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS order_reference TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS verification TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_asked_at TIMESTAMP;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_responded_at TIMESTAMP;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_response_note TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS invite_id INTEGER;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP;

-- Review links a vendor (or the owner) sends to a client for one event.
CREATE TABLE IF NOT EXISTS review_invites (
    id SERIAL PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    review_type TEXT NOT NULL DEFAULT 'vendor',
    listing_id INTEGER,
    client_name TEXT NOT NULL,
    client_email TEXT NOT NULL,
    event_type TEXT,
    event_date TEXT,
    event_area TEXT,
    service_provided TEXT,
    created_by TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    used_at TIMESTAMP,
    review_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_review_invites_listing ON review_invites (listing_id);
