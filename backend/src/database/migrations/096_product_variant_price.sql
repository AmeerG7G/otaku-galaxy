-- 096_product_variant_price.sql
-- سعرٌ خاصّ اختياري لكل تصميم/خيار (2026-11-23، طلب المالك: «إضافة التصاميم بالجملة»).
--
-- • `product_variants.price` NULL = التصميم **يرث** سعر المنتج (`products.price`)؛
--   رقمٌ موجب = سعرٌ خاصّ لهذا التصميم وحده. تعديل سعر المنتج لاحقاً يحرّك كل
--   تصميمٍ وارث ولا يمسّ سعراً خاصّاً، ومسحُ السعر الخاص (NULL) يعيد الوراثة.
-- • السعر يُحسب على الخادم وحده: سطر العربة = COALESCE(سعر التصميم، سعر المنتج).
-- • عرض القطعتين (085) والسعر السابق (016) يسريان على التصاميم الوارثة وحدها
--   (قرار المالك 2026-11-23): تصميمٌ بسعرٍ خاص يُباع بسعره بالضبط، بلا عرض.
-- • لا ترحيل بيانات: كل تصميمٍ قائم يبقى وارثاً (NULL)، فلا يتغيّر سعرٌ معروض.
-- • الطلبات القائمة لا تُمسّ: `order_items.price` لقطة السعر وقت الطلب أصلاً.
--
-- التراجع: scripts/rollback/096_product_variant_price.down.sql (يرفض متى وُجد سعرٌ خاص).

ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS price NUMERIC(12, 2);

ALTER TABLE product_variants
  ADD CONSTRAINT product_variants_price_positive
    CHECK (price IS NULL OR (price > 0 AND price <= 1000000000));
