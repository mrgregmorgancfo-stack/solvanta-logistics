-- Preview-only index for bounded export range seeks.
CREATE INDEX IF NOT EXISTS idx_preview_intake_export_email ON preview_intake(lower(trim(email)));
