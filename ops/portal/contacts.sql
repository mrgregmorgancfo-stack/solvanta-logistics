-- Preview-only intake. Never addressable by legacy WhatsApp or staff login.
CREATE TABLE IF NOT EXISTS preview_intake(
 email TEXT PRIMARY KEY COLLATE NOCASE NOT NULL,
 company TEXT, country TEXT, contact_name TEXT, job_title TEXT, phone TEXT,
 evidence TEXT NOT NULL, restricted INTEGER NOT NULL CHECK(restricted IN (0,1)),
 source TEXT NOT NULL, imported TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE VIEW IF NOT EXISTS preview_directory AS
 SELECT company_name,contact_id,contact_name,job_title,email,phone_e164,verification_status,do_not_contact,'Directory' AS evidence FROM supplier_directory
 UNION ALL
 SELECT coalesce(nullif(company,''),substr(email,instr(email,'@')+1)),email,contact_name,job_title,email,phone,
 CASE WHEN evidence='verified_business_domain' THEN 'verified' ELSE 'unverified' END,restricted,evidence FROM preview_intake i
 WHERE NOT EXISTS(SELECT 1 FROM supplier_contacts c WHERE c.email=i.email COLLATE NOCASE);
