-- يعكس 101_banner_art_placement.sql — يُسقط أعمدة موضع صورة البنر وقيدَيها.
-- العكس يُفقد المواضع التي حفظها المسؤول، فتعود كل البنرات للرسم الافتراضي
-- (طرف النهاية، موسَّطة، نازلة ١٥٪). لا بيانات أخرى تُمسّ. معاملةٌ واحدة.
BEGIN;
ALTER TABLE banners DROP CONSTRAINT IF EXISTS banners_art_placement_range;
ALTER TABLE banners DROP CONSTRAINT IF EXISTS banners_art_placement_complete;
ALTER TABLE banners
  DROP COLUMN IF EXISTS art_scale,
  DROP COLUMN IF EXISTS art_y,
  DROP COLUMN IF EXISTS art_x;
DELETE FROM schema_migrations WHERE name = '101_banner_art_placement.sql';
COMMIT;
