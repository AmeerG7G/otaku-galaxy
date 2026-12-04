-- يعكس 105_banner_layout.sql — يُسقط عمود التصميم الحرّ وقيده.
-- العكس يُفقد التصاميم المحفوظة، فتعود كل البنرات للرسم القائم (موضع 101 أو
-- الافتراضي) في كل نسخ التطبيق. لا بيانات أخرى تُمسّ. معاملةٌ واحدة.
BEGIN;
ALTER TABLE banners DROP CONSTRAINT IF EXISTS banners_layout_shape;
ALTER TABLE banners DROP COLUMN IF EXISTS layout;
DELETE FROM schema_migrations WHERE name = '105_banner_layout.sql';
COMMIT;
