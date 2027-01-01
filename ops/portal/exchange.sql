CREATE TABLE IF NOT EXISTS preview_responses(
 id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id),
 author TEXT NOT NULL, title TEXT NOT NULL, rfq TEXT, revision INTEGER,
 price TEXT, currency TEXT, lead TEXT, freight TEXT, terms TEXT,
 pdf BLOB CHECK(length(pdf)<=1048576), created TEXT DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(rfq,revision,supplier_id)
);
CREATE INDEX IF NOT EXISTS preview_response_company ON preview_responses(supplier_id,created);
