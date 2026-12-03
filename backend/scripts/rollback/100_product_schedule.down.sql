-- يعكس 100_product_schedule.sql.
-- [CRITICAL] يرفض متى وُجد منتجٌ بموعد ظهورٍ أو بيعٍ في المستقبل: إسقاط العمودين
-- حينها يُظهر منتجاً مخفياً ويفتح بيع منتجٍ «قريباً» فوراً، بصمت.
-- شغّله: psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/rollback/100_product_schedule.down.sql
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM products
              WHERE publish_at > now() OR available_for_sale_at > now()) THEN
    RAISE EXCEPTION '100 rollback refused: products scheduled in the future exist';
  END IF;
END;
$$;
DELETE FROM admin_notification_prefs WHERE key = 'product_schedule';
ALTER TABLE admin_notification_prefs DROP CONSTRAINT IF EXISTS admin_notification_prefs_key_check;
ALTER TABLE admin_notification_prefs
  ADD CONSTRAINT admin_notification_prefs_key_check
    CHECK (key IN ('new_order', 'account_request', 'restock_request'));
DELETE FROM push_outbox WHERE event_key = 'product_schedule';
DROP TABLE IF EXISTS product_schedule_events;
DROP INDEX IF EXISTS idx_products_publish_at;
DROP INDEX IF EXISTS idx_products_available_for_sale_at;
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_sale_not_before_publish;
ALTER TABLE products DROP COLUMN IF EXISTS publish_at;
ALTER TABLE products DROP COLUMN IF EXISTS available_for_sale_at;
DELETE FROM schema_migrations WHERE name = '100_product_schedule.sql';
COMMIT;
