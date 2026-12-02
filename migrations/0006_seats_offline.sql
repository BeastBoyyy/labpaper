-- Phase 5: seat lock and the offline USB pack.

-- The PC (seat number) each student must use when a test has seat lock on.
ALTER TABLE students ADD COLUMN seat TEXT;
ALTER TABLE tests ADD COLUMN seat_lock INTEGER NOT NULL DEFAULT 0;
-- PIN shown on the board at START; unlocks the papers in the offline pack.
ALTER TABLE tests ADD COLUMN offline_pin TEXT;

-- attempts gets the 'offline' status (paper is in the USB pack, answers come back as a file) and the PC it was taken on.
-- SQLite can't change a CHECK rule in place, so the table is rebuilt.
PRAGMA defer_foreign_keys = true;
CREATE TABLE attempts_new (
  id INTEGER PRIMARY KEY,
  test_id INTEGER NOT NULL REFERENCES tests (id),
  student_id INTEGER NOT NULL REFERENCES students (id),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'pending', 'writing', 'locked', 'submitted', 'offline')),
  paper TEXT NOT NULL,
  answers TEXT NOT NULL DEFAULT '{}',
  strikes INTEGER NOT NULL DEFAULT 0,
  events TEXT NOT NULL DEFAULT '[]',
  paper_served INTEGER NOT NULL DEFAULT 0,
  unlocked INTEGER NOT NULL DEFAULT 0,
  marks TEXT NOT NULL DEFAULT '{}',
  score REAL,
  max_score REAL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER,
  submit_reason TEXT,                  -- student | time | strikes | teacher (+ offline: the file says which)
  joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
  seb INTEGER NOT NULL DEFAULT 0,
  pc TEXT,                             -- PC the paper is tied to (seat lock); NULL = not checked / teacher approved
  offline INTEGER NOT NULL DEFAULT 0,  -- 1 = taken on an offline PC from the USB pack
  UNIQUE (test_id, student_id)
);
INSERT INTO attempts_new (id, test_id, student_id, status, paper, answers, strikes, events, paper_served, unlocked, marks, score, max_score,
  reviewed, submitted_at, submit_reason, joined_at, seb)
SELECT id, test_id, student_id, status, paper, answers, strikes, events, paper_served, unlocked, marks, score, max_score,
  reviewed, submitted_at, submit_reason, joined_at, seb FROM attempts;
DROP TABLE attempts;
ALTER TABLE attempts_new RENAME TO attempts;
