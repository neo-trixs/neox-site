-- One-shot migration: attribution columns, events table, message attribution.
-- D1 SQLite does not support "ADD COLUMN IF NOT EXISTS"; run this exactly once
-- against an existing database (new installs should use schema.sql instead).
ALTER TABLE visits ADD COLUMN source TEXT NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN medium TEXT NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN campaign TEXT NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN content TEXT NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN term TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_visits_source ON visits(source);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  event TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  source TEXT NOT NULL DEFAULT '',
  medium TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  detail TEXT,
  session TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_event ON events(event);

ALTER TABLE messages ADD COLUMN source TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN medium TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN campaign TEXT NOT NULL DEFAULT '';
