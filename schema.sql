-- RISE Teacher Certification: database schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  campus      TEXT NOT NULL,
  standard    INTEGER NOT NULL,          -- highest standard (grade) the teacher teaches, 1-12
  created_at  INTEGER NOT NULL,
  mentor_email      TEXT,                -- the mentor teacher this teacher named
  mentor_invited_at INTEGER,
  mentor_nudged_at  INTEGER,
  kind        TEXT NOT NULL DEFAULT 'teacher',  -- teacher | mentor | principal
  language    TEXT,                             -- language the teacher teaches in
  profile_confirmed INTEGER NOT NULL DEFAULT 1, -- 0 = imported teacher who must confirm standard and language at first sign-in
  pw_hash     TEXT,                              -- optional password (PBKDF2); set only by someone already signed in with an emailed code
  pw_fails    INTEGER NOT NULL DEFAULT 0,
  pw_locked_until INTEGER
);
CREATE INDEX IF NOT EXISTS idx_users_mentor ON users(mentor_email);

CREATE TABLE IF NOT EXISTS codes (         -- one-time sign-in codes (hashed)
  email       TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL,
  signup_json TEXT,                       -- name/campus/standard for first-time sign-ups
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS auth_requests ( -- for rate limiting code requests
  email TEXT NOT NULL,
  ip    TEXT,
  at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_email ON auth_requests(email, at);
CREATE INDEX IF NOT EXISTS idx_auth_ip ON auth_requests(ip, at);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  expires_at  INTEGER NOT NULL,
  code_at     INTEGER                    -- when this session was opened with an emailed code (null = opened with a password)
);

CREATE TABLE IF NOT EXISTS answers (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  qid         TEXT NOT NULL,              -- e.g. "1.2-4"
  text        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, qid)
);

CREATE TABLE IF NOT EXISTS paste_events (  -- every time text was pasted into an answer box
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  qid         TEXT NOT NULL,
  at          INTEGER NOT NULL,
  chars       INTEGER NOT NULL,
  preview     TEXT
);
CREATE INDEX IF NOT EXISTS idx_paste_user ON paste_events(user_id, qid);

CREATE TABLE IF NOT EXISTS progress (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  lesson_id   TEXT NOT NULL,
  done_at     INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id),
  module          INTEGER NOT NULL,
  video_link      TEXT NOT NULL,
  went_well       TEXT NOT NULL,
  would_change    TEXT NOT NULL,
  feedback_req    TEXT NOT NULL,
  is_resubmission INTEGER NOT NULL DEFAULT 0,
  reviewer_name   TEXT NOT NULL,
  reviewer_email  TEXT NOT NULL,
  paste_count     INTEGER NOT NULL DEFAULT 0,
  snapshot_json   TEXT NOT NULL,          -- questions + answers exactly as submitted
  email_subject   TEXT,
  email_html      TEXT,
  email_sent      INTEGER NOT NULL DEFAULT 0,
  email_attempts  INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  sent_at         INTEGER,
  review_status   TEXT NOT NULL DEFAULT 'pending',   -- pending | passed | revise | ai
  reviewed_at     INTEGER,
  review_token    TEXT,                             -- secret in the reviewer's evaluation link
  language        TEXT,                             -- language the teacher teaches in
  eval_json       TEXT,                             -- rubric items the evaluator ticked
  eval_comment    TEXT,
  outcome_at      INTEGER                           -- when the result email went to the teacher
);
CREATE INDEX IF NOT EXISTS idx_sub_token ON submissions(review_token);
CREATE INDEX IF NOT EXISTS idx_sub_user ON submissions(user_id, module);

CREATE TABLE IF NOT EXISTS meta (          -- reviewer rotation counter
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO meta(key, value) VALUES ('rotation', 0);

CREATE TABLE IF NOT EXISTS reviewers (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email     TEXT NOT NULL,
  active    INTEGER NOT NULL DEFAULT 1,
  position  INTEGER NOT NULL,
  languages TEXT NOT NULL DEFAULT 'English'
);
INSERT OR IGNORE INTO reviewers (id, name, email, active, position) VALUES
  (1, 'Alex',   'adouglas2@gmail.com',       1, 1),
  (2, 'David',  'jdsmailes@gmail.com',       1, 2),
  (3, 'Nancy',  'nancysorensen33@gmail.com', 1, 3),
  (4, 'Bobby',  'bobby.tuttle@lovett.org',   1, 4),
  (5, 'Kavita', 'Kevitachaudhary@gmail.com', 1, 5),
  (6, 'Wade',   'morriswh@gmail.com',        1, 6);
-- Keep the rotation where it was: next in line = (old counter mod 6) + 1.
INSERT OR IGNORE INTO meta (key, value) SELECT 'next_id', (value % 6) + 1 FROM meta WHERE key = 'rotation';

CREATE TABLE IF NOT EXISTS unlocks (
  user_id  INTEGER PRIMARY KEY REFERENCES users(id),
  upto     INTEGER NOT NULL
);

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
-- A mentor's digital signature on one lesson's practice task.
CREATE TABLE IF NOT EXISTS signoffs (
  user_id        INTEGER NOT NULL REFERENCES users(id),   -- the teacher
  lesson_id      TEXT NOT NULL,                            -- e.g. "1.3"
  mentor_user_id INTEGER NOT NULL REFERENCES users(id),
  mentor_email   TEXT NOT NULL,
  mentor_name    TEXT NOT NULL,
  signed_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);
CREATE INDEX IF NOT EXISTS idx_signoffs_mentor ON signoffs(mentor_user_id);

-- Every sign / un-sign, so there is a permanent record even if a sign-off is later removed.
CREATE TABLE IF NOT EXISTS signoff_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL,
  lesson_id      TEXT NOT NULL,
  mentor_user_id INTEGER NOT NULL,
  mentor_email   TEXT NOT NULL,
  action         TEXT NOT NULL,                            -- signed | removed
  at             INTEGER NOT NULL
);

-- Principals are added by the administrator: one campus each, one principal per campus (enforced by the app).
CREATE TABLE IF NOT EXISTS principals (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  email     TEXT NOT NULL UNIQUE,
  name      TEXT NOT NULL,
  campuses  TEXT NOT NULL,                                 -- JSON array holding exactly one campus, e.g. ["Bihar"]
  created_at INTEGER NOT NULL
);

-- One observation record per teacher per module.
CREATE TABLE IF NOT EXISTS observations (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id            INTEGER NOT NULL REFERENCES users(id),  -- the teacher observed
  module             INTEGER NOT NULL,
  observer_user_id   INTEGER NOT NULL,                       -- the principal (or admin) who last saved it
  observer_name      TEXT NOT NULL,
  observed_on        TEXT,                                   -- YYYY-MM-DD, the day of the observation
  notes              TEXT NOT NULL DEFAULT '',
  signed_at          INTEGER,                                -- principal's final sign-off (timestamp)
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  UNIQUE (user_id, module)
);

-- Pictures of the principal's handwritten notes. Stored as base64 text in D1 (the page shrinks each
-- picture first). If an R2 bucket named PHOTOS is ever bound to the Worker, new pictures go there instead.
CREATE TABLE IF NOT EXISTS observation_photos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  observation_id INTEGER NOT NULL REFERENCES observations(id),
  content_type   TEXT NOT NULL,
  bytes          INTEGER NOT NULL,
  data_b64       TEXT,                                       -- null when the picture lives in R2
  r2_key         TEXT,
  uploaded_by    INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_obs ON observation_photos(observation_id);

-- Kavita handles Hindi and English videos.
UPDATE reviewers SET languages = 'Hindi,English' WHERE lower(name) = 'kavita';

-- Extra sign-in addresses for one account (e.g. a principal who uses two email addresses).
CREATE TABLE IF NOT EXISTS email_aliases (
  alias   TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id)
);
