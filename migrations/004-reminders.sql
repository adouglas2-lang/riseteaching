-- Reminders to reviewers who have not sent their evaluation: day 7 and day 12 after submission (deadline is day 14).
ALTER TABLE submissions ADD COLUMN remind7_at INTEGER;
ALTER TABLE submissions ADD COLUMN remind12_at INTEGER;
-- Submissions that already exist were made under the old process: never remind for them.
UPDATE submissions SET remind7_at = 0, remind12_at = 0;
