-- 108_product_bulk_batches.sql
-- إنشاء المنتجات بالجملة — مفتاح عدم التكرار للدفعة (STEP 100، 2026-12-06).
--
-- ═══════════════ المشكلة ═══════════════
-- `POST /api/admin/products/bulk` ينشئ حتى ٨٠ منتجاً مستقلاً في معاملةٍ واحدة.
-- إن التُزمت المعاملة وضاع الردّ (انقطاع شبكة، مهلة) فأعاد المسؤول الإرسال،
-- كانت ستُنشأ ٨٠ نسخةً مكرّرة. لا عمود في `products` يعرف «هذه الدفعة نفسها».
--
-- ═══════════════ ما يضيفه ═══════════════
-- صفٌّ واحد لكل دفعةٍ مُلتزَمة، مفتاحه `Idempotency-Key` (UUID) الذي ترسله اللوحة:
--   • `fingerprint`: SHA-256 لجسم الطلب بعد التحقق — المفتاح نفسه بجسمٍ آخر
--     يُرفض 409 `IDEMPOTENCY_KEY_REUSED` بدل أن يعيد دفعةً لا تخصّه.
--   • `product_ids`: المنتجات المنشأة بترتيب البنود — الإعادة تعيدها نفسها.
-- الصفّ يُدرَج **أول** المعاملة: طلبٌ متزامن بالمفتاح نفسه ينتظر على الفهرس الفريد
-- حتى تُحسم الأولى، ثم يقرأ الدفعة الملتزَمة (أو يُكمل إن تراجعت الأولى).
--
-- لا تغيير في `products` ولا `product_images` ولا المخزون: كل منتجٍ في الدفعة
-- منتجٌ عاديّ بكل قيوده. `product_ids` ليست مفتاحاً أجنبياً (مصفوفة)؛ منتجٌ
-- حُذف لاحقاً يُتخطّى عند الإعادة.
--
-- التراجع: scripts/rollback/108_product_bulk_batches.down.sql (يسقط الجدول وحده).

CREATE TABLE IF NOT EXISTS product_bulk_batches (
  idempotency_key UUID PRIMARY KEY,
  admin_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  fingerprint     TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  product_ids     UUID[] NOT NULL DEFAULT '{}'
                  CHECK (cardinality(product_ids) <= 80),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_product_bulk_batches_admin
  ON product_bulk_batches (admin_id, created_at DESC);
