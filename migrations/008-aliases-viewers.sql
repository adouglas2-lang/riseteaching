-- A person may sign in with more than one email address; the extra addresses point at one account.
CREATE TABLE IF NOT EXISTS email_aliases (
  alias   TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id)
);
-- View-only staff accounts are users with kind = 'viewer' (they can read every campus, never change anything).
