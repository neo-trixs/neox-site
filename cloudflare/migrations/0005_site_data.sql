CREATE TABLE IF NOT EXISTS site_data (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL DEFAULT 'application/json; charset=utf-8',
  body TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
