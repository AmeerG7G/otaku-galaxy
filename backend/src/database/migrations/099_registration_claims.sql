-- 099_registration_claims.sql
-- الدخول التلقائي بعد موافقة الإدارة (2026-11-23).
--
-- • `POST /auth/register` يصدر لمن **كتب** كلمة مرور الحساب المعلَّق (أو أثبتها
--   عند استئناف طلبه) «تذكرةً» = معرّف + سرٌّ عشوائي (٣٢ بايت). السرّ يُعاد للعميل
--   مرةً واحدة ولا يُخزَّن هنا إلا تجزئته (SHA-256) — كجلسات واتساب (093).
-- • بعد موافقة الإدارة يستبدل العميل التذكرة **مرةً واحدة** بجلسةٍ عادية
--   (`POST /auth/register/claim`) — التوكن نفسه الذي يصدره الدخول.
-- • التذكرة مربوطة بالحساب وبطلبه وبـ`token_version` وقت إصدارها: إعادةُ تعيين
--   كلمة المرور أو الإيقاف أو إبطال الجلسات (كلها ترفع النسخة) تُميتها.
-- • لا كلمة مرور ولا توكن هنا. الرقم ليس هنا أيضاً: الحساب مرجعٌ بالمعرّف.
--
-- التراجع: scripts/rollback/099_registration_claims.down.sql

CREATE TABLE IF NOT EXISTS registration_claims (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_request_id  UUID NOT NULL REFERENCES account_requests(id) ON DELETE CASCADE,
  secret_hash         BYTEA NOT NULL CHECK (octet_length(secret_hash) = 32),
  token_version       INTEGER NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at          TIMESTAMPTZ NOT NULL,
  consumed_at         TIMESTAMPTZ,
  CONSTRAINT registration_claims_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS registration_claims_user_open_idx
  ON registration_claims (user_id) WHERE consumed_at IS NULL;
