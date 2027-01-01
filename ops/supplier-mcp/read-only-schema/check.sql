-- Read only. Compare all seven definitions with expand.sql before release.
SELECT type,name,sql FROM sqlite_master
WHERE lower(name) IN ('supplier_conversations','supplier_messages','contact_consents',
 'whatsapp_consent_audit','whatsapp_suppressions','idx_wa_messages_conversation',
 'idx_wa_consent_contact') ORDER BY name;

-- Required parent tables and the existing read path. No records returned.
SELECT s.id,s.company_name,s.country,s.product_category,c.id,c.supplier_id,
 c.phone_e164,c.whatsapp,c.contact_name,c.job_title,c.verification_status,
 c.do_not_contact FROM suppliers s JOIN supplier_contacts c ON c.supplier_id=s.id LIMIT 0;
SELECT id,email,active,role FROM staff_users LIMIT 0;
PRAGMA foreign_key_check;
