-- Additive production portal tables; existing records are preserved.
CREATE TABLE IF NOT EXISTS preview_procurement (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  kind TEXT NOT NULL CHECK(kind IN ('RFQ','Quotation','Catalogue','Order','Communication')),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  title TEXT NOT NULL,
  state TEXT NOT NULL,
  details TEXT NOT NULL CHECK(json_valid(details)),
  actor TEXT NOT NULL REFERENCES staff_users(id),
  recorded TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(id,revision)
);
CREATE INDEX IF NOT EXISTS preview_procurement_supplier ON preview_procurement(supplier_id,kind);
CREATE VIEW IF NOT EXISTS preview_current AS
SELECT p.* FROM preview_procurement p WHERE NOT EXISTS
(SELECT 1 FROM preview_procurement n WHERE n.id=p.id AND n.revision>p.revision);

-- Supplier credentials are separate from staff and from contact intake.
CREATE TABLE IF NOT EXISTS preview_supplier_access (
 email TEXT PRIMARY KEY COLLATE NOCASE,
 supplier_id TEXT NOT NULL REFERENCES suppliers(id),
 invited_by TEXT NOT NULL REFERENCES staff_users(id),
 issued INTEGER NOT NULL,
 invite_hash TEXT,
 salt TEXT, digest TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
 session_hash TEXT, expires INTEGER, disabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS preview_responses(
 id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id),
 author TEXT NOT NULL, title TEXT NOT NULL, rfq TEXT, revision INTEGER,
 price TEXT, currency TEXT, lead TEXT, freight TEXT, terms TEXT,
 pdf BLOB CHECK(length(pdf)<=1048576), created TEXT DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(rfq,revision,supplier_id)
);
CREATE INDEX IF NOT EXISTS preview_response_company ON preview_responses(supplier_id,created);

CREATE VIEW IF NOT EXISTS preview_directory AS SELECT company_name,contact_id,contact_name,job_title,email,phone_e164,verification_status,do_not_contact,'Directory' AS evidence FROM supplier_directory;
