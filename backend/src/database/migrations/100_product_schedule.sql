-- 100_product_schedule.sql
-- جدولة ظهور المنتج وطرحه للبيع (STEP 90، 2026-11-23).
--
-- • `products.publish_at`: لحظة ظهور المنتج للعامة. NULL = يظهر متى كان فعّالاً
--   (سلوك كل منتجٍ قائم، بلا تغيير).
-- • `products.available_for_sale_at`: لحظة فتح البيع. NULL = يُباع متى ظهر
--   (سلوك كل منتجٍ قائم). بينهما المنتج «قريباً»: يُعرض ولا يُشترى، وسعره لا يُعرض.
-- • الظهور والبيع يُحسمان **وقت الاستعلام** من هذين العمودين (`now()`): لا حالة
--   تقلبها مهمة، فلا يتأخّر ظهورٌ ولا يضيع بإعادة تشغيل. المهمة الدورية
--   (`productScheduleJob`) تسجّل الانتقالات وتنبّه المسؤول متى تعذّر فتح البيع
--   (لا سعر، لا مخزون…) وتبلّغ المنتظرين متى فُتح.
-- • القيمتان TIMESTAMPTZ (UTC في القاعدة كسائر الأعمدة)؛ اللوحة تُدخلهما بتوقيت
--   بغداد وتُرسلهما بإزاحتهما.
-- • لا ترحيل بيانات: كل منتجٍ قائم يبقى بقيمتين NULL، أي كما هو الآن.
--
-- التراجع: scripts/rollback/100_product_schedule.down.sql (يرفض متى وُجد منتجٌ مجدول).

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS publish_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS available_for_sale_at TIMESTAMPTZ;

-- البيع لا يسبق الظهور: منتجٌ يُباع قبل أن يُرى تناقض.
ALTER TABLE products
  ADD CONSTRAINT products_sale_not_before_publish
    CHECK (publish_at IS NULL OR available_for_sale_at IS NULL OR available_for_sale_at >= publish_at);

CREATE INDEX IF NOT EXISTS idx_products_publish_at
  ON products (publish_at) WHERE publish_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_available_for_sale_at
  ON products (available_for_sale_at) WHERE available_for_sale_at IS NOT NULL;

-- سجلّ الانتقالات المجدولة — صفٌّ واحد لكل (منتج، نوع، موعد): المفتاح الفريد هو
-- حارس التكرار، فنسختان من المهمة أو إعادة تشغيل لا تُنتجان انتقالاً ثانياً.
-- إعادة الجدولة موعدٌ جديد = صفٌّ جديد.
--   status: done = تمّ؛ blocked = حلّ موعد البيع وشرطٌ ناقص (reasons)؛
--           failed = عطلٌ أثناء المعالجة (error) — يُعاد في الدورة التالية.
--   resolved_at: حُسم التنبيه (اكتمل الشرط، أو أُعيدت الجدولة، أو أُخفي المنتج).
CREATE TABLE IF NOT EXISTS product_schedule_events (
  id            BIGSERIAL PRIMARY KEY,
  product_id    UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('publish', 'sale')),
  scheduled_for TIMESTAMPTZ NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('done', 'blocked', 'failed')),
  reasons       TEXT[] NOT NULL DEFAULT '{}',
  error         TEXT,
  attempts      INTEGER NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  processed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at   TIMESTAMPTZ,
  UNIQUE (product_id, kind, scheduled_for)
);

CREATE INDEX IF NOT EXISTS idx_product_schedule_events_open
  ON product_schedule_events (product_id)
  WHERE status <> 'done' AND resolved_at IS NULL;

-- تنبيه المسؤول «تعذّر فتح البيع» حدثُ دفعٍ جديد يمكن إطفاؤه كغيره.
ALTER TABLE admin_notification_prefs
  DROP CONSTRAINT IF EXISTS admin_notification_prefs_key_check;
ALTER TABLE admin_notification_prefs
  ADD CONSTRAINT admin_notification_prefs_key_check
    CHECK (key IN ('new_order', 'account_request', 'restock_request', 'product_schedule'));
