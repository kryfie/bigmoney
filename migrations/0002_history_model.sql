CREATE TABLE IF NOT EXISTS historical_models (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
