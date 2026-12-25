CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  helpful INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  body TEXT,
  email TEXT,
  path TEXT,
  ip_hash TEXT,
  source TEXT NOT NULL DEFAULT '',
  medium TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_feedback_ts ON feedback(ts);
CREATE INDEX IF NOT EXISTS idx_feedback_helpful ON feedback(helpful);
