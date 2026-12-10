-- يعكس 109_media_variants.sql.
-- يسقط جدول النسخ والعمودين المضافين إلى `media_files` وحدها. الأعمدة القائمة
-- والملفات الأصلية لم تتغيّر أصلاً. ملفات النسخ (`*.thumb400.webp`…) تبقى على
-- القرص بلا مرجع — لا تُحذف هنا (§8.5: الوسائط لا تُحذف آلياً).
-- [CRITICAL] أرجِع الخادم إلى إصدارٍ لا يقرأ `media_variants` قبل تشغيل هذا.
-- معاملةٌ واحدة (انظر 084.down): الكل أو لا شيء.
BEGIN;
DROP INDEX IF EXISTS idx_media_files_variants_pending;
DROP TABLE IF EXISTS media_variants;
ALTER TABLE media_files
  DROP COLUMN IF EXISTS variants_error,
  DROP COLUMN IF EXISTS variants_generated_at;
DELETE FROM schema_migrations WHERE name = '109_media_variants.sql';
COMMIT;
