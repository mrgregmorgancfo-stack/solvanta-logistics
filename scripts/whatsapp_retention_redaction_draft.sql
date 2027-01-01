-- DRAFT ONLY: do not execute until policy and legal hold workflow approved.
-- Preserve message identifiers, timestamps, suppression, consent and dispatch records.
-- Requires a separately approved whatsapp_retention_holds table keyed by conversation_id.
UPDATE supplier_messages SET body=NULL
WHERE body IS NOT NULL AND created_at < datetime('now','-90 days')
AND NOT EXISTS (SELECT 1 FROM whatsapp_retention_holds h WHERE h.conversation_id=supplier_messages.conversation_id);
