-- يعكس 098_restock_subscription_kind.sql — يُسقط عمود النوع وحده.
-- اشتراكات «ذكرني» القائمة تبقى اشتراكاتٍ عادية: تُبلَّغ بنصّ «عاد للتوفر».
BEGIN;
ALTER TABLE restock_subscriptions DROP COLUMN IF EXISTS kind;
DELETE FROM schema_migrations WHERE name = '098_restock_subscription_kind.sql';
COMMIT;
