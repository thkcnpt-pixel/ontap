-- cloudflare-worker/lt9-schema.sql — Schema Cloudflare D1 cho Lộ trình 9+ (ontap-lt9)
CREATE TABLE IF NOT EXISTS lt9_accounts (
  uid TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  stamp TEXT NOT NULL,
  due INTEGER NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lt9_accounts_due ON lt9_accounts(due);

CREATE TABLE IF NOT EXISTS lt9_pages (
  uid TEXT NOT NULL,
  page_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (uid, page_id)
);
