-- Teachers imported from the old tracking sheet must confirm their standard and language on first sign-in.
-- Default 1 = already confirmed (everyone who signed up through the site). Imported teachers are set to 0.
ALTER TABLE users ADD COLUMN profile_confirmed INTEGER NOT NULL DEFAULT 1;
