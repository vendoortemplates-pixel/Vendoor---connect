-- People who ticked "Email me when new vendors join". One click unsubscribes.
CREATE TABLE IF NOT EXISTS subscribers (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT,
    source TEXT,
    token TEXT NOT NULL UNIQUE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    unsubscribed_at TIMESTAMP
);
-- One row per weekly "new vendors" email.
CREATE TABLE IF NOT EXISTS digest_runs (
    id SERIAL PRIMARY KEY,
    sent_at TIMESTAMP NOT NULL DEFAULT NOW(),
    listing_ids TEXT,
    recipients INTEGER NOT NULL DEFAULT 0
);
-- Vendor recommendations: which listing they became, and when we told the client.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS listing_id INTEGER;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS notified_at TIMESTAMP;
