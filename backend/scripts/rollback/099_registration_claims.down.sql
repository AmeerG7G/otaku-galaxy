-- يعكس 099_registration_claims.sql.
-- التذاكر مؤقّتة بطبيعتها: إسقاطها يعيد كل زبونٍ معلَّق إلى الدخول اليدوي بكلمته
-- بعد الموافقة (السلوك السابق) — لا حساب ولا طلب يُمسّ.
-- شغّله: psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/rollback/099_registration_claims.down.sql
BEGIN;
DROP TABLE IF EXISTS registration_claims;
DELETE FROM schema_migrations WHERE name = '099_registration_claims.sql';
COMMIT;
