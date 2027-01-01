-- Optional passwords. The emailed code still verifies an address the first time someone signs in (and is the way back in
-- after a forgotten password); a password can only be set by a session that was opened with a code.
ALTER TABLE users ADD COLUMN pw_hash TEXT;
ALTER TABLE users ADD COLUMN pw_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN pw_locked_until INTEGER;
ALTER TABLE sessions ADD COLUMN code_at INTEGER;
