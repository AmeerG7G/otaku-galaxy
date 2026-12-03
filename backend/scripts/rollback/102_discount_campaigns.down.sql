-- يعكس 102_discount_campaigns.sql.
-- [CRITICAL] يمحو الحملات ونطاقاتها وسجلّها، ولقطة الحملة على بنود الطلبات.
-- مبالغ الطلبات المحفوظة (`price`, `line_total`, `products_total`, `total`) تبقى
-- كما هي — ما دفعه الزبون لا يُعاد حسابه — لكن سبب الفرق عن السعر المعلَن يُفقد.
-- صدّرها أولاً إن احتجت أثرها:
--   SELECT id, order_id, campaign_id, campaign_name, campaign_discount
--     FROM order_items WHERE campaign_id IS NOT NULL;
-- معاملةٌ واحدة (انظر 084.down): الكل أو لا شيء.
BEGIN;
DROP TRIGGER IF EXISTS trg_order_items_campaign_snapshot ON order_items;
DROP FUNCTION IF EXISTS guard_order_item_campaign_snapshot();
ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_campaign_snapshot;
ALTER TABLE order_items
  DROP COLUMN IF EXISTS campaign_discount,
  DROP COLUMN IF EXISTS campaign_name,
  DROP COLUMN IF EXISTS campaign_id;
DROP FUNCTION IF EXISTS product_campaign_offer(UUID, UUID, UUID, NUMERIC, NUMERIC, NUMERIC, TIMESTAMPTZ);
DROP TABLE IF EXISTS discount_campaign_events;
DROP TABLE IF EXISTS discount_campaign_targets;
DROP TABLE IF EXISTS discount_campaigns;
DELETE FROM schema_migrations WHERE name = '102_discount_campaigns.sql';
COMMIT;
