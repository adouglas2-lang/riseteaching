-- Module gating: a teacher unlocks module N+1 when their module N submission is marked Passed.
-- This table lets an admin unlock modules by hand (for example for teachers who finished earlier modules before the site existed).
CREATE TABLE IF NOT EXISTS unlocks (
  user_id  INTEGER PRIMARY KEY REFERENCES users(id),
  upto     INTEGER NOT NULL
);
