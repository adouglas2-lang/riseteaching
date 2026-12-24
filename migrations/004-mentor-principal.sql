-- Digital checklists: mentor sign-offs, principal observations (with photos of handwritten notes).
-- Run once on an existing database. (schema.sql already contains all of this for new databases.)
--
-- NOTE for the live riseteaching database: mentor_invited_at and mentor_nudged_at were ALREADY added on
-- Dec 15 2026, so those two ALTER lines are left out below (SQLite errors if a column already exists).
-- Everything else in this file still needs to be run.
-- UPDATE: the whole migration was applied to the live database on Dec 15 2026.

-- Which mentor teacher a teacher named, and what kind of account this is.
ALTER TABLE users ADD COLUMN mentor_email TEXT;
ALTER TABLE users ADD COLUMN kind TEXT NOT NULL DEFAULT 'teacher';   -- teacher | mentor | principal
-- (already applied: ALTER TABLE users ADD COLUMN mentor_invited_at INTEGER;)
-- (already applied: ALTER TABLE users ADD COLUMN mentor_nudged_at INTEGER;)
CREATE INDEX IF NOT EXISTS idx_users_mentor ON users(mentor_email);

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
