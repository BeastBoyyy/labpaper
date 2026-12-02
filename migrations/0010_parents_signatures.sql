-- Parent emails, how strictly the AI checks written answers, the report email to parents, teachers' signatures.
ALTER TABLE students ADD COLUMN parent_email TEXT;
ALTER TABLE tests ADD COLUMN strictness INTEGER NOT NULL DEFAULT 3;    -- 1 very lenient … 3 balanced … 5 very strict
ALTER TABLE tests ADD COLUMN email_parents INTEGER NOT NULL DEFAULT 1; -- 1 = email the parent once a paper is fully marked
ALTER TABLE attempts ADD COLUMN mailed_at INTEGER;                      -- when the report went to the parent
ALTER TABLE attempts ADD COLUMN mail_error TEXT;                        -- why the last try failed

-- Apart from teachers: every request reads the teacher row, and an image is tens of KB.
CREATE TABLE signatures (
  teacher_id INTEGER PRIMARY KEY REFERENCES teachers (id),
  image TEXT NOT NULL,  -- data:image/png;base64,…
  key TEXT NOT NULL     -- random; the emailed sheet loads /api/signature/<teacher id>?k=<key>
);
-- Student ID only: on this test's link a student logs in with just their Student ID (no secret code).
-- Such a login is tied to that one test (sessions.test_id).
ALTER TABLE tests ADD COLUMN id_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN test_id INTEGER;
