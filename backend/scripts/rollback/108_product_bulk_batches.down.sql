-- يعكس 108_product_bulk_batches.sql.
-- يسقط سجلّ دفعات الإنشاء بالجملة وحده. المنتجات المنشأة بالجملة منتجاتٌ عادية
-- وتبقى كما هي؛ ما يُفقد هو حماية إعادة الطلب لدفعاتٍ سابقة فقط.
-- معاملةٌ واحدة (انظر 084.down): الكل أو لا شيء.
BEGIN;
DROP TABLE IF EXISTS product_bulk_batches;
DELETE FROM schema_migrations WHERE name = '108_product_bulk_batches.sql';
COMMIT;
