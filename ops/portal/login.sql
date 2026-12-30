-- Supplier credentials are separate from staff and from contact intake.
CREATE TABLE IF NOT EXISTS preview_supplier_access (
 email TEXT PRIMARY KEY COLLATE NOCASE,
 supplier_id TEXT NOT NULL REFERENCES suppliers(id),
 invited_by TEXT NOT NULL REFERENCES staff_users(id),
 issued INTEGER NOT NULL,
 invite_hash TEXT,
 salt TEXT, digest TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
 session_hash TEXT, expires INTEGER, disabled INTEGER NOT NULL DEFAULT 0
);
