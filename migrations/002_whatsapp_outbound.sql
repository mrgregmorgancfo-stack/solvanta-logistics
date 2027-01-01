CREATE TABLE IF NOT EXISTS whatsapp_dispatches (
 id TEXT PRIMARY KEY NOT NULL,
 actor_id TEXT NOT NULL,
 contact_id TEXT NOT NULL,
 phone_number_id TEXT NOT NULL,
 peer_id TEXT NOT NULL,
 body_hash TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','accepted','unknown')),
 provider_message_id TEXT UNIQUE,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS whatsapp_consent_audit (
 id TEXT PRIMARY KEY NOT NULL,
 actor_id TEXT NOT NULL,
 contact_id TEXT NOT NULL,
 peer_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('granted','revoked')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wa_dispatch_contact ON whatsapp_dispatches(contact_id,created_at);
