-- 109_media_variants.sql
-- نسخ الصور المصغّرة (G-10، OG-PERF-01، 2026-12-09) — إضافةٌ بحتة.
--
-- ═══════════════ المشكلة ═══════════════
-- صور المنتجات تُقدَّم بحجمها الأصلي (الوسيط 144 KB، p90 949 KB، الأقصى 4.3 MB)
-- حتى في بطاقةٍ عرضها 180 بكسل. الهاتف ينزّل الأصل كاملاً لكل بطاقة.
--
-- ═══════════════ ما يضيفه ═══════════════
-- • `media_variants`: صفٌّ لكل نسخة WebP مشتقّة من ملفٍ في `media_files`
--   (`thumb` ≈ 400 بكسل، `medium` ≈ 1200 بكسل). الملف بجوار أصله تحت `/uploads`
--   فيُقدَّم من المكان نفسه بالتخزين المؤقّت نفسه.
-- • `media_files.variants_generated_at`: متى عولج الملف (NULL = لم يُعالَج بعد) —
--   هو ما يجعل الملء الرجعي قابلاً للاستئناف وتشغيله الثاني لا يفعل شيئاً.
--   ملفٌ صغير لا يحتاج نسخة يُعلَّم معالَجاً بلا صفوف.
-- • `media_files.variants_error`: سبب فشل التوليد (للسجلّ والتشخيص)؛ الأصل يبقى.
--
-- لا تغيير في أي عمودٍ قائم ولا في أي ملفٍ أصلي: العملاء الذين لا يعرفون
-- النسخ يقرؤون `url` كما كانوا.
--
-- التراجع: scripts/rollback/109_media_variants.down.sql (يسقط الجدول والعمودين؛
-- ملفات النسخ على القرص تبقى بلا ضرر — لا شيء يشير إليها).

CREATE TABLE IF NOT EXISTS media_variants (
  media_id    UUID NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
  variant     TEXT NOT NULL CHECK (variant IN ('thumb', 'medium')),
  storage_key TEXT NOT NULL UNIQUE,
  url         TEXT NOT NULL,
  mime_type   TEXT NOT NULL CHECK (mime_type = 'image/webp'),
  width       INTEGER NOT NULL CHECK (width > 0),
  height      INTEGER NOT NULL CHECK (height > 0),
  size_bytes  INTEGER NOT NULL CHECK (size_bytes > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (media_id, variant)
);

ALTER TABLE media_files
  ADD COLUMN IF NOT EXISTS variants_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS variants_error        TEXT;

-- طابور الملء الرجعي: ما لم يُعالَج بعد، بترتيبٍ ثابت للاستئناف.
CREATE INDEX IF NOT EXISTS idx_media_files_variants_pending
  ON media_files (created_at, id)
  WHERE variants_generated_at IS NULL;
