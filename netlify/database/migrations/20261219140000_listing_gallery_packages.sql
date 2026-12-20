-- Vendor profiles: up to 7 extra photos (the main photo stays in listings.photo_data_url)
-- and up to 3 packages (JSON: [{ name, price, includes }]).
ALTER TABLE listings ADD COLUMN IF NOT EXISTS packages TEXT;
CREATE TABLE IF NOT EXISTS listing_photos (
    id SERIAL PRIMARY KEY,
    listing_id INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    data_url TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_listing_photos_listing ON listing_photos (listing_id);
