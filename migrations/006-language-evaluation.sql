-- Teacher language, reviewer languages, and the evaluation form.
ALTER TABLE users ADD COLUMN language TEXT;
ALTER TABLE reviewers ADD COLUMN languages TEXT NOT NULL DEFAULT 'English';
UPDATE reviewers SET languages = 'Hindi,English' WHERE lower(name) = 'kavita';
ALTER TABLE submissions ADD COLUMN language TEXT;
ALTER TABLE submissions ADD COLUMN eval_json TEXT;      -- which rubric items were ticked
ALTER TABLE submissions ADD COLUMN eval_comment TEXT;
ALTER TABLE submissions ADD COLUMN outcome_at INTEGER;  -- when the evaluation email went to the teacher
