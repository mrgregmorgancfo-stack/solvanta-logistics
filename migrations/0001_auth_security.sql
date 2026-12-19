PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS staff_sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('staff','admin','enrollment')),
 idle_expires_at TEXT NOT NULL, absolute_expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_user ON staff_sessions(user_id);
CREATE TABLE IF NOT EXISTS staff_mfa (
 user_id TEXT PRIMARY KEY REFERENCES staff_users(id) ON DELETE CASCADE,
 secret_ciphertext TEXT NOT NULL, secret_iv TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
 last_used_step INTEGER, created_at TEXT NOT NULL, enabled_at TEXT
);
CREATE TABLE IF NOT EXISTS staff_login_challenges (
 challenge_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
 expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_staff_challenge_user ON staff_login_challenges(user_id);
CREATE TABLE IF NOT EXISTS staff_recovery_codes (
 code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL, used_at TEXT
);
CREATE TABLE IF NOT EXISTS auth_rate_limits(bucket_key TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_auth_rate_expiry ON auth_rate_limits(expires_at);
CREATE TABLE IF NOT EXISTS auth_events(
 id TEXT PRIMARY KEY, event TEXT NOT NULL, subject_hash TEXT, ip_hash TEXT, user_id TEXT, outcome TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_events_created ON auth_events(created_at);
