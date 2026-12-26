CREATE TABLE IF NOT EXISTS whatsapp_suppressions (
 phone_number_id TEXT NOT NULL,
 peer_id TEXT NOT NULL,
 source_message_id TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(phone_number_id,peer_id)
);
CREATE TABLE IF NOT EXISTS whatsapp_dispatch_cancellations (
 dispatch_id TEXT PRIMARY KEY NOT NULL REFERENCES whatsapp_dispatches(id) ON DELETE CASCADE,
 reason TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wa_dispatch_peer_time ON whatsapp_dispatches(phone_number_id,peer_id,created_at);
CREATE INDEX IF NOT EXISTS idx_wa_dispatch_actor_time ON whatsapp_dispatches(actor_id,created_at);
CREATE INDEX IF NOT EXISTS idx_wa_status_phone_message ON message_status_events(phone_number_id,provider_message_id,status);
INSERT OR IGNORE INTO whatsapp_suppressions(phone_number_id,peer_id,source_message_id)
SELECT c.phone_number_id,c.peer_id,m.provider_message_id FROM supplier_messages m
JOIN supplier_conversations c ON c.id=m.conversation_id
WHERE m.direction='inbound' AND m.message_type='text'
AND lower(replace(replace(replace(trim(m.body,char(9)||char(10)||char(13)||' '),'É','é'),'Ê','ê'),'È','è'))
IN ('stop','unsubscribe','cancel','end','quit','stop all','stop messages','opt out','désabonner','désinscription','arrêt');
