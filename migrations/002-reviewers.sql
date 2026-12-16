-- Moves the reviewer list from src/config.js into the database so the admin page can manage it.
CREATE TABLE IF NOT EXISTS reviewers (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email     TEXT NOT NULL,
  active    INTEGER NOT NULL DEFAULT 1,
  position  INTEGER NOT NULL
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
