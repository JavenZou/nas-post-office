-- NAS 小邮局 初始数据库结构 (SQLite)
-- 时间字段统一使用 UTC ISO-8601 字符串；文件大小单位为字节。

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mailboxes (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  target_dir            TEXT NOT NULL,
  max_file_size         INTEGER NOT NULL,
  max_token_total       INTEGER NOT NULL,
  default_expire_days   INTEGER NOT NULL,
  one_time_enabled      INTEGER NOT NULL DEFAULT 1,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  id             TEXT PRIMARY KEY,
  token_hash     TEXT NOT NULL UNIQUE,
  mailbox_id     TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  type           TEXT NOT NULL CHECK (type IN ('normal', 'one_time')),
  label          TEXT,
  expires_at     TEXT NOT NULL,
  max_total_size INTEGER NOT NULL,
  used_bytes     INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'revoked', 'expired')),
  created_at     TEXT NOT NULL,
  used_at        TEXT,
  revoked_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_tokens_mailbox ON tokens(mailbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tokens_expiry ON tokens(status, expires_at);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id              TEXT PRIMARY KEY,
  token_id        TEXT NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  mailbox_id      TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  ip_hash         TEXT,
  started_at      TEXT NOT NULL,
  ended_at        TEXT,
  last_activity_at TEXT NOT NULL,
  total_bytes     INTEGER NOT NULL DEFAULT 0,
  file_count      INTEGER NOT NULL DEFAULT 0,
  active_uploads  INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ended', 'expired'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON upload_sessions(token_id, status);
CREATE INDEX IF NOT EXISTS idx_sessions_activity ON upload_sessions(status, last_activity_at);

CREATE TABLE IF NOT EXISTS files (
  id                TEXT PRIMARY KEY,
  mailbox_id        TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE RESTRICT,
  token_id          TEXT REFERENCES tokens(id) ON DELETE SET NULL,
  upload_session_id TEXT REFERENCES upload_sessions(id) ON DELETE SET NULL,
  original_name     TEXT NOT NULL,
  stored_name       TEXT NOT NULL,
  relative_path     TEXT NOT NULL,
  storage_area      TEXT NOT NULL DEFAULT 'shared' CHECK (storage_area IN ('shared', 'recycle')),
  size              INTEGER NOT NULL,
  mime              TEXT NOT NULL,
  sha256            TEXT,
  status            TEXT NOT NULL DEFAULT 'staging'
                    CHECK (status IN ('staging', 'active', 'recycled', 'deleted')),
  category          TEXT NOT NULL DEFAULT 'other',
  expire_at         TEXT NOT NULL,
  recycled_at       TEXT,
  purge_at          TEXT,
  deleted_at        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_mailbox ON files(mailbox_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_expiry ON files(status, expire_at);
CREATE INDEX IF NOT EXISTS idx_files_purge ON files(status, purge_at);
CREATE INDEX IF NOT EXISTS idx_files_session ON files(upload_session_id);

CREATE TABLE IF NOT EXISTS admin_users (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash   TEXT NOT NULL,
  password_salt   TEXT NOT NULL,
  password_params TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  csrf_token   TEXT NOT NULL,
  ip_hash      TEXT,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS ai_jobs (
  id          TEXT PRIMARY KEY,
  file_id     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  result_json TEXT,
  created_at  TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT,
  detail     TEXT,
  ip_hash    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, created_at DESC);
