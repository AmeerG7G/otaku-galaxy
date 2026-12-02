-- 101_banner_art_placement.sql
-- موضع صورة بنر البطل وحجمها كما يضبطهما المسؤول بالسحب في لوحة التحكم.
--
-- ═══════════════ القرار (2026-12-02) ═══════════════
--
-- المسؤول يحرّك الشخصية داخل بطاقة البطل ويكبّرها أو يصغّرها بصرياً، بدل
-- الموضع الثابت في الكود (طرف النهاية، موسَّطة، نازلة ١٥٪ — قرار 2026-10-26).
--
-- ═══════════════ نموذج الإحداثيات ═══════════════
--
-- كل القيم نِسَبٌ لا بكسلات، فتصدق على كل عرض شاشة واتجاه ولغة:
--   art_x     ∈ [0, 1] — موضع الصورة أفقياً في المساحة الحرّة لصندوق الرسم:
--               0 ملتصقةٌ بجهة النهاية (كما الآن)، 1 ملتصقةٌ بحدّ عمود النصّ.
--               الصندوق يبدأ بعد النصّ، فلا قيمةٌ هنا تُدخل الصورة تحته.
--   art_y     ∈ [0, 1] — مركز الصورة عمودياً، نسبةً من ارتفاع الصندوق:
--               0.5 الوسط. المركز داخل الصندوق دائماً، فنصف الصورة على الأقل
--               يُرى، وما يتجاوز حافّة البطاقة تقصّه البطاقة.
--   art_scale ∈ [0.5, 2] — مضاعِف الارتفاع الأساسي للصورة (١٦٨). العرض
--               يتبع نسبة الصورة ولا يتجاوز عرض الصندوق، فلا تشويه.
--
-- ═══════════════ البنرات القائمة ═══════════════
--
-- الأعمدة الثلاثة `NULL` = «لم يضبط المسؤول شيئاً» = الرسم القديم حرفياً.
-- لا تعبئة لصفٍّ قائم، فلا يتحرّك أي بنرٍ حتى يحفظ المسؤول موضعاً جديداً.
-- الثلاثة معاً أو لا شيء — قيدٌ يمنع موضعاً نصف محفوظ.

ALTER TABLE banners
  ADD COLUMN IF NOT EXISTS art_x DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS art_y DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS art_scale DOUBLE PRECISION;

ALTER TABLE banners DROP CONSTRAINT IF EXISTS banners_art_placement_complete;
ALTER TABLE banners ADD CONSTRAINT banners_art_placement_complete CHECK (
  (art_x IS NULL AND art_y IS NULL AND art_scale IS NULL)
  OR (art_x IS NOT NULL AND art_y IS NOT NULL AND art_scale IS NOT NULL)
);

ALTER TABLE banners DROP CONSTRAINT IF EXISTS banners_art_placement_range;
ALTER TABLE banners ADD CONSTRAINT banners_art_placement_range CHECK (
  (art_x IS NULL OR art_x BETWEEN 0 AND 1)
  AND (art_y IS NULL OR art_y BETWEEN 0 AND 1)
  AND (art_scale IS NULL OR art_scale BETWEEN 0.5 AND 2)
);
