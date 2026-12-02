CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS worlds (
  id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);
CREATE TABLE IF NOT EXISTS saves (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  world_id TEXT NOT NULL,
  name TEXT NOT NULL,
  clock TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  settings TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS saves_session ON saves(session_id, created_at DESC);
CREATE TABLE IF NOT EXISTS records (
  save_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (save_id, kind, id)
);
CREATE INDEX IF NOT EXISTS records_kind ON records(save_id, kind);
CREATE TABLE IF NOT EXISTS configs (
  session_id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS turns_guard (
  op_id TEXT PRIMARY KEY,
  save_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  UNIQUE (save_id, request_id)
);
