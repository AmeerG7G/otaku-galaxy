-- 104_auth_sessions.sql
-- جلسات الدخول وإبطالها من الخادم — `POST /auth/logout` (STEP 94، 2026-12-03).
--
-- • كل دخولٍ (أو دخولٍ تلقائي بعد الموافقة) يُنشئ صفّاً هنا، ومعرّفه `sid` في
--   التوكن. التجديد يمدّ الصفّ نفسه ويوقّع توكناً بالمعرّف نفسه — فالجلسة سلسلةُ
--   توكنات، وإبطالُ الصفّ يُسقط السلسلة كلها مهما جُدِّدت.
-- • الخروج يُبطل صفّ **هذا الجهاز** وحده (`revoked_at`)؛ جلسات الأجهزة الأخرى
--   ونسخة التوكن (`users.token_version`) لا تُمسّ.
-- • توكنٌ بلا `sid` (صدر قبل هذه الهجرة) يبقى صالحاً كما كان. خروجُه يكتب هنا
--   صفّاً مُبطلاً يحمل تجزئة التوكن (SHA-256) وموعد انتهائه الموثَّق (`exp`)،
--   وتجديدُه يكتب صفّاً حيّاً بالتجزئة نفسها — فلا يُحيي خروجٌ لاحق نسخته القديمة.
-- • لا تعبئة: لا جلسة قائمة تُبطَل ولا صفّ موجود يتغيّر. الأعمدة الجديدة في
--   جدولَي الأجهزة NULL = «سُجّل قبل الجلسات أو بتوكنٍ قديم»، كما كان سلوكه.
--
-- التراجع: scripts/rollback/104_auth_sessions.down.sql — بعد إرجاع الـAPI أولاً
-- (الـAPI الجديد يرفض كل توكنٍ له `sid` بلا صفّه).

CREATE TABLE IF NOT EXISTS auth_sessions (
  id                   UUID PRIMARY KEY,
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_renewed_at      TIMESTAMPTZ,
  expires_at           TIMESTAMPTZ NOT NULL,
  revoked_at           TIMESTAMPTZ,
  revoked_reason       TEXT,
  legacy_token_sha256  BYTEA,
  CONSTRAINT auth_sessions_revoked_reason_known
    CHECK (revoked_reason IS NULL OR revoked_reason IN ('logout')),
  CONSTRAINT auth_sessions_revocation_complete
    CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT auth_sessions_legacy_hash_length
    CHECK (legacy_token_sha256 IS NULL OR octet_length(legacy_token_sha256) = 32)
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expires_idx ON auth_sessions (expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS auth_sessions_legacy_token_uidx
  ON auth_sessions (legacy_token_sha256) WHERE legacy_token_sha256 IS NOT NULL;

-- الجهاز مربوطٌ بالجلسة التي سجّلته: خروجُها يعطّله، وخروجُ غيرها لا يمسّه.
ALTER TABLE device_tokens
  ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES auth_sessions(id) ON DELETE SET NULL;
ALTER TABLE admin_push_devices
  ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES auth_sessions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS device_tokens_session_idx
  ON device_tokens (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_push_devices_session_idx
  ON admin_push_devices (session_id) WHERE session_id IS NOT NULL;
