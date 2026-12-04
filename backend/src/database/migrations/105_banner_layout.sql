-- 105_banner_layout.sql
-- التصميم الحرّ للبنر (STEP 93، 2026-12-03): المسؤول يضع النصّ والصورة ويحدّد
-- حجم كلٍّ وطبقته بحرّية على لوحة البنر، للّوحة الكبيرة والشريط الترويجي.
--
-- ═══════════════ الرقم ═══════════════
-- 103 = `103_retire_whatsapp_tables.sql` (على Production). 104 محجوزٌ لـ
-- `104_auth_sessions.sql` (feat/session-revocation، تنسيقٌ بين الجلستين
-- 2026-12-03). لا 104+ على أي فرعٍ آخر، فهذه 105.
--
-- ═══════════════ النموذج ═══════════════
-- `layout` JSONB، `NULL` = لا تصميم حرّ = الرسم القائم حرفياً (art_x/y/scale
-- من 101 أو الافتراضي). البنية والقواعد يتحقّق منها الخادم
-- (`backend/src/utils/bannerLayout.ts`) قبل الكتابة، لأنها تعتمد على موضع البنر:
--   { "version": 1, "elements": [ { kind, x, y, w, h, z, hidden?, fit?,
--     aspect?, fontSize?, align? } ] }
-- القيد هنا حزامُ أمانٍ للشكل فقط (كائنٌ بإصدار 1)، لا يكرّر الهندسة.
--
-- ═══════════════ التوافق ═══════════════
-- لا تعبئة: كل بنرٍ قائم يبقى `NULL` فلا يتغيّر شيء حتى يحفظ المسؤول تصميماً.
-- نسخ التطبيق الأقدم تتجاهل المفتاح الجديد وترسم الموضع القائم؛ الأحدث ترسم
-- التصميم. أعمدة 101 لا تُمسّ، فتبقى ما تراه النسخ الأقدم.

ALTER TABLE banners ADD COLUMN IF NOT EXISTS layout JSONB;

ALTER TABLE banners DROP CONSTRAINT IF EXISTS banners_layout_shape;
ALTER TABLE banners ADD CONSTRAINT banners_layout_shape CHECK (
  layout IS NULL
  OR (
    jsonb_typeof(layout) = 'object'
    AND layout->'version' = '1'::jsonb
    AND jsonb_typeof(layout->'elements') = 'array'
  )
);
