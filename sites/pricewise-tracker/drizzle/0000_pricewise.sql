CREATE TABLE IF NOT EXISTS pricewise_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL DEFAULT 0,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pricewise_usage (
  provider TEXT NOT NULL,
  month TEXT NOT NULL,
  calls INTEGER NOT NULL,
  PRIMARY KEY (provider, month)
);
