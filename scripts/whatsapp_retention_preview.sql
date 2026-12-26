-- Read-only retention assessment. No deletion or schema changes.
-- Use only on the intended database. Age is based on local ingestion time.
WITH cutoff AS (SELECT datetime('now','-90 days') AS ts)
SELECT 'message_content' AS category, COUNT(*) AS eligible
FROM supplier_messages, cutoff WHERE created_at < ts AND body IS NOT NULL
UNION ALL
SELECT 'delivery_status', COUNT(*) FROM message_status_events, cutoff WHERE created_at < ts
UNION ALL
SELECT 'empty_or_expired_conversations', COUNT(*) FROM supplier_conversations c, cutoff
WHERE c.created_at < ts AND NOT EXISTS (
 SELECT 1 FROM supplier_messages m WHERE m.conversation_id=c.id AND m.created_at >= ts
)
UNION ALL
SELECT 'protected_consent_records', COUNT(*) FROM contact_consents
UNION ALL
SELECT 'protected_suppressions', COUNT(*) FROM whatsapp_suppressions
UNION ALL
SELECT 'protected_dispatch_records', COUNT(*) FROM whatsapp_dispatches;
