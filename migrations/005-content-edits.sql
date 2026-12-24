-- Lets the admin edit lesson text and reflection questions on the site.
CREATE TABLE IF NOT EXISTS content_overrides (   -- the live edited version of a page (JSON); absent = original text
  key         TEXT PRIMARY KEY,                  -- home | m:N:intro | m:N:capstone | l:N.N
  value       TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT
);
CREATE TABLE IF NOT EXISTS content_history (     -- every saved version, so edits can be undone
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  key       TEXT NOT NULL,
  value     TEXT,                                -- NULL = reverted to the original
  saved_at  INTEGER NOT NULL,
  saved_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_hist_key ON content_history(key, id);
