-- Teachers can sign themselves up at /register. Their account is 'pending' until an admin approves it.
ALTER TABLE teachers ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
