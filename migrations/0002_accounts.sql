CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('teacher', 'student')),
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (kind, user_id);

CREATE TABLE classes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL UNIQUE,
  teacher_id INTEGER NOT NULL REFERENCES teachers (id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE students (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  roll TEXT NOT NULL,
  name TEXT NOT NULL,
  login_id TEXT NOT NULL,          -- shown on slip, e.g. 9B-23
  login_key TEXT NOT NULL UNIQUE,  -- login_id without dashes/spaces, uppercase
  code TEXT NOT NULL,              -- ponytail: stored readable so slips can be reprinted; low-stakes, teacher-only
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  flagged_at INTEGER,              -- last blocked "already logged in elsewhere" attempt
  UNIQUE (class_id, roll)
);
