CREATE TABLE questions (
  id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES teachers (id),
  topic TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('mcq', 'short')),
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  text TEXT NOT NULL,
  options TEXT,                    -- MCQ: JSON array of option texts
  answer TEXT,                     -- MCQ: index of the correct option; short: model answer (optional)
  marks INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0, -- kept so old papers can still be reviewed
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX questions_teacher ON questions (teacher_id, deleted);

CREATE TABLE tests (
  id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES teachers (id),
  class_id INTEGER NOT NULL REFERENCES classes (id),
  title TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  topics TEXT NOT NULL DEFAULT '[]',   -- JSON array; empty = every topic
  mcq_count INTEGER NOT NULL,
  short_count INTEGER NOT NULL,
  max_strikes INTEGER NOT NULL DEFAULT 2, -- 0 = only record, never auto-submit
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'running', 'ended')),
  code TEXT UNIQUE,                    -- 5 digits while open/running
  started_at INTEGER,
  ends_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE attempts (
  id INTEGER PRIMARY KEY,
  test_id INTEGER NOT NULL REFERENCES tests (id),
  student_id INTEGER NOT NULL REFERENCES students (id),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'pending', 'writing', 'locked', 'submitted')),
  paper TEXT NOT NULL,                 -- JSON [{q: questionId, o: [option order]}]
  answers TEXT NOT NULL DEFAULT '{}',  -- JSON {questionId: original option index | text}
  strikes INTEGER NOT NULL DEFAULT 0,
  events TEXT NOT NULL DEFAULT '[]',   -- JSON [{t, what}]
  paper_served INTEGER NOT NULL DEFAULT 0,
  unlocked INTEGER NOT NULL DEFAULT 0,
  marks TEXT NOT NULL DEFAULT '{}',    -- JSON {questionId: marks awarded}
  score REAL,
  max_score REAL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER,
  submit_reason TEXT,                  -- student | time | strikes | teacher
  joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (test_id, student_id)
);
