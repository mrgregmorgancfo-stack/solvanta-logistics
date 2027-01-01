CREATE TABLE supplier_conversations (
  id TEXT PRIMARY KEY NOT NULL,
  phone_number_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  contact_id TEXT REFERENCES supplier_contacts(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(phone_number_id,peer_id)
);

CREATE TABLE supplier_messages (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES supplier_conversations(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
  message_type TEXT NOT NULL,
  body TEXT,
  provider_timestamp TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE contact_consents (
  id TEXT PRIMARY KEY NOT NULL,
  contact_id TEXT NOT NULL REFERENCES supplier_contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel='whatsapp'),
  state TEXT NOT NULL CHECK(state IN ('granted','revoked')),
  evidence TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_wa_messages_conversation ON supplier_messages(conversation_id,created_at);

CREATE INDEX idx_wa_consent_contact ON contact_consents(contact_id,recorded_at);

CREATE TABLE whatsapp_consent_audit (
  id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('granted', 'revoked')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE whatsapp_suppressions (
  phone_number_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(phone_number_id,peer_id)
);
