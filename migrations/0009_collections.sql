-- Collections: a teacher's own named sets of questions (a past paper, a chapter's exercises, the questions of a test).
-- A question can be in many collections; deleting a collection never deletes its questions.
CREATE TABLE collections (
  id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES teachers (id),
  name TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX collections_teacher ON collections (teacher_id);

CREATE TABLE collection_questions (
  collection_id INTEGER NOT NULL REFERENCES collections (id),
  question_id INTEGER NOT NULL REFERENCES questions (id),
  PRIMARY KEY (collection_id, question_id)
);
CREATE INDEX collection_questions_q ON collection_questions (question_id);

-- A test can draw only from some collections (JSON array of ids; empty = the whole bank), on top of topics and levels.
ALTER TABLE tests ADD COLUMN collections TEXT NOT NULL DEFAULT '[]';
