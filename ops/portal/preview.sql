-- Only on solvanta-logistics-preview-db. The version history is the portal audit log.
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
