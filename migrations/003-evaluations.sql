-- Evaluations are now written on the site (#/review/<token>) and emailed to the teacher by the site.
ALTER TABLE submissions ADD COLUMN eval_status TEXT;          -- 'passed' | 'revise' once the reviewer has sent it
ALTER TABLE submissions ADD COLUMN eval_text TEXT;
ALTER TABLE submissions ADD COLUMN eval_subject TEXT;
ALTER TABLE submissions ADD COLUMN eval_html TEXT;
ALTER TABLE submissions ADD COLUMN eval_cc TEXT;              -- comma-separated cc list used
ALTER TABLE submissions ADD COLUMN eval_reply_to TEXT;
ALTER TABLE submissions ADD COLUMN eval_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN eval_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN eval_sent_at INTEGER;
ALTER TABLE submissions ADD COLUMN eval_saved_at INTEGER;
