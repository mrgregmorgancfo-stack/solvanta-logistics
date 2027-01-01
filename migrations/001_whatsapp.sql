-- Additive WhatsApp migration. Apply to preview first.
CREATE TABLE IF NOT EXISTS supplier_conversations (
 id TEXT PRIMARY KEY NOT NULL, phone_number_id TEXT NOT NULL, peer_id TEXT NOT NULL,
 contact_id TEXT REFERENCES supplier_contacts(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(phone_number_id,peer_id)
);
CREATE TABLE IF NOT EXISTS supplier_messages (
 id TEXT PRIMARY KEY NOT NULL, conversation_id TEXT NOT NULL REFERENCES supplier_conversations(id) ON DELETE CASCADE,
 provider_message_id TEXT NOT NULL UNIQUE, direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
 message_type TEXT NOT NULL, body TEXT, provider_timestamp TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS message_status_events (
 id TEXT PRIMARY KEY NOT NULL, phone_number_id TEXT NOT NULL, provider_message_id TEXT NOT NULL,
 status TEXT NOT NULL, provider_timestamp TEXT NOT NULL, error_code TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS webhook_events (
 id TEXT PRIMARY KEY NOT NULL, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS contact_consents (
 id TEXT PRIMARY KEY NOT NULL, contact_id TEXT NOT NULL REFERENCES supplier_contacts(id) ON DELETE CASCADE,
 channel TEXT NOT NULL CHECK(channel='whatsapp'), state TEXT NOT NULL CHECK(state IN ('granted','revoked')),
 evidence TEXT NOT NULL, recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wa_messages_conversation ON supplier_messages(conversation_id,created_at);
CREATE INDEX IF NOT EXISTS idx_wa_status_message ON message_status_events(provider_message_id,provider_timestamp);
CREATE INDEX IF NOT EXISTS idx_wa_consent_contact ON contact_consents(contact_id,recorded_at);
