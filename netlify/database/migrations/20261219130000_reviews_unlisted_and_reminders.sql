-- Reviews of vendors not listed yet are kept (status 'held_unlisted') after the
-- reviewer confirms their email, and published automatically when the vendor joins.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS unlisted_contact TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS held_at TIMESTAMP;
-- Weekly reminders to vendors about live reviews they haven't confirmed.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_reminded_at TIMESTAMP;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS vendor_reminders INTEGER NOT NULL DEFAULT 0;
