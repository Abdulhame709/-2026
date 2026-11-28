-- 006 — تخزين الملفات في قاعدة البيانات (الاستضافة السحابية بلا قرص دائم)
-- kinds: upload (كشوفات + شعار الشركة) و backup (نسخ احتياطية مشفّرة).
-- الملفات تُقرأ بالاسم فقط ولا يُسمح باجتياز مسارات؛ البصمة تُخزَّن للتحقق.
CREATE TABLE IF NOT EXISTS file_blobs (
  name        text PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('upload', 'backup')),
  content     bytea NOT NULL,
  sha256      char(64) NOT NULL,
  size_bytes  integer NOT NULL CHECK (size_bytes >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_file_blobs_kind_created
  ON file_blobs(kind, created_at DESC);
