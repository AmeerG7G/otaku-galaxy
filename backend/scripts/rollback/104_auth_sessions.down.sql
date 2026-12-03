-- يعكس 104_auth_sessions.sql.
-- [CRITICAL] أرجِع الـAPI إلى ما قبل STEP 94 **أولاً**: الـAPI الجديد يرفض كل توكنٍ
-- يحمل `sid` بلا صفّه هنا، فإسقاط الجدول تحته يُخرج كل من دخل بعد النشر.
-- الـAPI القديم يتجاهل `sid`، فالتوكنات كلها تبقى صالحة حتى انتهائها — لكن الخروج
-- يعود محلياً فقط: جلسةٌ أُبطلت بالخروج تعود صالحة حتى `exp` توكنها.
-- لا بيانات عمل هنا. أعمدة الأجهزة تسقط ولا جهاز يتعطّل.
-- شغّله: psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/rollback/104_auth_sessions.down.sql
BEGIN;
DROP INDEX IF EXISTS admin_push_devices_session_idx;
DROP INDEX IF EXISTS device_tokens_session_idx;
ALTER TABLE admin_push_devices DROP COLUMN IF EXISTS session_id;
ALTER TABLE device_tokens DROP COLUMN IF EXISTS session_id;
DROP TABLE IF EXISTS auth_sessions;
DELETE FROM schema_migrations WHERE name = '104_auth_sessions.sql';
COMMIT;
