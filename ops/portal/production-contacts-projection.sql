
CREATE TABLE IF NOT EXISTS live_supplier_directory_projection(contact_id TEXT PRIMARY KEY,email TEXT,company_name TEXT,country TEXT,product_category TEXT,contact_name TEXT,job_title TEXT,phone_e164 TEXT,verification_status TEXT,do_not_contact INTEGER);
CREATE TABLE IF NOT EXISTS live_supplier_email_projection(id TEXT PRIMARY KEY,general_email TEXT,company_name TEXT,country TEXT,product_category TEXT);
CREATE TABLE IF NOT EXISTS live_contact_projection_state(id INTEGER PRIMARY KEY CHECK(id=1),digest TEXT NOT NULL);
CREATE VIEW IF NOT EXISTS live_contact_directory AS SELECT contact_id,email,company_name,country,product_category,contact_name,job_title,phone_e164,verification_status,do_not_contact FROM supplier_directory UNION ALL SELECT contact_id,email,company_name,country,product_category,contact_name,job_title,phone_e164,verification_status,do_not_contact FROM live_supplier_directory_projection;
CREATE VIEW IF NOT EXISTS live_contact_suppliers AS SELECT id,general_email,company_name,country,product_category FROM suppliers UNION ALL SELECT id,general_email,company_name,country,product_category FROM live_supplier_email_projection;

