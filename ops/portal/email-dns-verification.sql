-- Apply ONLY to solvanta-logistics-preview-db (a598dd24-7ee5-44a9-a65a-fb9f304e0681).
-- The DNS evidence queue is separate from the original contact and consent records.
CREATE TABLE IF NOT EXISTS preview_email_domain_checks (
 domain TEXT PRIMARY KEY COLLATE NOCASE NOT NULL,
 contacts INTEGER NOT NULL CHECK(contacts>0),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','retry','mx_present','implicit_mx','null_mx','nxdomain','no_mail_route','invalid_domain','unknown')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt INTEGER NOT NULL DEFAULT 0,
 checked_at TEXT,
 detail TEXT
);

CREATE INDEX IF NOT EXISTS preview_dns_pending ON preview_email_domain_checks(status,next_attempt,domain);

CREATE TABLE IF NOT EXISTS preview_dns_control (id INTEGER PRIMARY KEY CHECK(id=1), lease_until INTEGER NOT NULL DEFAULT 0, lease_token TEXT NOT NULL DEFAULT '', paused_until INTEGER NOT NULL DEFAULT 0);

INSERT INTO preview_dns_control(id) VALUES(1) ON CONFLICT(id) DO NOTHING;

WITH raw AS (SELECT lower(trim(email)) email FROM preview_intake WHERE trim(email)<>'' UNION SELECT lower(trim(email)) FROM supplier_directory WHERE email IS NOT NULL AND trim(email)<>'' UNION SELECT lower(trim(general_email)) FROM suppliers WHERE general_email IS NOT NULL AND trim(general_email)<>''), domains AS (SELECT substr(email,instr(email,'@')+1) domain,COUNT(*) contacts FROM raw WHERE instr(email,'@')>0 AND substr(email,instr(email,'@')+1)<>'' GROUP BY 1) INSERT INTO preview_email_domain_checks(domain,contacts) SELECT domain,contacts FROM domains WHERE 1 ON CONFLICT(domain) DO UPDATE SET contacts=excluded.contacts WHERE contacts<>excluded.contacts;

