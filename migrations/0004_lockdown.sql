-- PC / seat number the student logged in from (set by the lab setup shortcut)
ALTER TABLE sessions ADD COLUMN pc TEXT;
-- either = normal browser or lockdown app; lockdown = Safe Exam Browser only
ALTER TABLE tests ADD COLUMN mode TEXT NOT NULL DEFAULT 'either' CHECK (mode IN ('either', 'lockdown'));
-- whether the paper was opened in Safe Exam Browser
ALTER TABLE attempts ADD COLUMN seb INTEGER NOT NULL DEFAULT 0;
