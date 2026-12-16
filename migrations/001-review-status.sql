-- Adds review tracking to submissions. Run once on an existing database.
ALTER TABLE submissions ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE submissions ADD COLUMN reviewed_at INTEGER;
ALTER TABLE submissions ADD COLUMN review_token TEXT;
CREATE INDEX IF NOT EXISTS idx_sub_token ON submissions(review_token);
