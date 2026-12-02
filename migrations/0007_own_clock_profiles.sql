-- Each student's own clock: it starts when the teacher lets them in, so a late student still gets the full time.
ALTER TABLE attempts ADD COLUMN started_at INTEGER;
ALTER TABLE attempts ADD COLUMN ends_at INTEGER;
-- Papers already running on the old shared clock keep it.
UPDATE attempts SET started_at = (SELECT started_at FROM tests WHERE tests.id = attempts.test_id),
  ends_at = (SELECT ends_at FROM tests WHERE tests.id = attempts.test_id)
  WHERE status IN ('writing', 'locked', 'submitted') AND test_id IN (SELECT id FROM tests WHERE started_at IS NOT NULL);

-- More test settings.
ALTER TABLE tests ADD COLUMN scheduled_at INTEGER;                      -- a draft opens by itself at this time
ALTER TABLE tests ADD COLUMN auto_admit INTEGER NOT NULL DEFAULT 0;     -- 1 = no waiting room: the clock starts when they join
ALTER TABLE tests ADD COLUMN show_score INTEGER NOT NULL DEFAULT 0;     -- 1 = student sees their marks after submitting
ALTER TABLE tests ADD COLUMN shuffle_q INTEGER NOT NULL DEFAULT 1;      -- 0 = questions in question-bank order
ALTER TABLE tests ADD COLUMN shuffle_opts INTEGER NOT NULL DEFAULT 1;   -- 0 = MCQ options in the order they were written
ALTER TABLE tests ADD COLUMN difficulty TEXT NOT NULL DEFAULT '[]';     -- JSON array; empty = every level
ALTER TABLE tests ADD COLUMN pass_pct INTEGER;                          -- pass mark in percent; NULL = none
ALTER TABLE tests ADD COLUMN instructions TEXT;                         -- shown to students before they start

-- Teacher profile.
ALTER TABLE teachers ADD COLUMN full_name TEXT;
ALTER TABLE teachers ADD COLUMN email TEXT;
ALTER TABLE teachers ADD COLUMN phone TEXT;
ALTER TABLE teachers ADD COLUMN subject TEXT;
ALTER TABLE teachers ADD COLUMN bio TEXT;
ALTER TABLE teachers ADD COLUMN last_login INTEGER;
-- The owner sits above every admin (set with: npm run admin -- --owner). Only the owner can change admins; nobody can demote or delete the owner.
ALTER TABLE teachers ADD COLUMN owner INTEGER NOT NULL DEFAULT 0;
