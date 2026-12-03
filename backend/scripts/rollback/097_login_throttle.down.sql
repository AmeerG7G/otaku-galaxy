-- يعكس 097_login_throttle.sql — يُسقط عدّاد محاولات الدخول وحده.
-- بعده يبقى حدّ (العنوان + الرقم) في الذاكرة كما كان قبل 097.
BEGIN;
DROP INDEX IF EXISTS idx_login_throttle_last_attempt;
DROP TABLE IF EXISTS login_throttle;
DELETE FROM schema_migrations WHERE name = '097_login_throttle.sql';
COMMIT;
