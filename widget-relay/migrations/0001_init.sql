-- Pulse BYO widget relay — push path accounts + latest widget payload.
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  owner_hash TEXT NOT NULL UNIQUE,
  binding_hash TEXT NOT NULL UNIQUE,
  binding_version INTEGER NOT NULL DEFAULT 0,
  recipient_hash TEXT UNIQUE,
  writer_version INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  widget_json TEXT,
  created_at INTEGER NOT NULL,
  last_publish_at INTEGER,
  last_widget_fetch_at INTEGER
);

CREATE INDEX accounts_unpaired
  ON accounts(created_at)
  WHERE recipient_hash IS NULL AND binding_version = 0;
