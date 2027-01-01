-- Run only after schema comparison. Before enabling any writer, expect five zero counts.
SELECT (SELECT count(*) FROM supplier_conversations) AS conversations,
 (SELECT count(*) FROM supplier_messages) AS messages,
 (SELECT count(*) FROM contact_consents) AS consents,
 (SELECT count(*) FROM whatsapp_consent_audit) AS audits,
 (SELECT count(*) FROM whatsapp_suppressions) AS suppressions;
PRAGMA foreign_key_check;
PRAGMA quick_check;
