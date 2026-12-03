-- يعكس 096_product_variant_price.sql.
-- [CRITICAL] يرفض متى وُجد تصميمٌ بسعرٍ خاص: إسقاط العمود حينها يعيد ذلك
-- التصميم إلى سعر المنتج بصمت (تغيير سعرٍ معروض). الطلبات لا تتأثر (لقطة).
-- شغّله: psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/rollback/096_product_variant_price.down.sql
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM product_variants WHERE price IS NOT NULL) THEN
    RAISE EXCEPTION '096 rollback refused: designs with a custom price exist';
  END IF;
END;
$$;
ALTER TABLE product_variants DROP CONSTRAINT IF EXISTS product_variants_price_positive;
ALTER TABLE product_variants DROP COLUMN IF EXISTS price;
DELETE FROM schema_migrations WHERE name = '096_product_variant_price.sql';
COMMIT;
