import type pg from 'pg';

type Db = pg.Pool | pg.PoolClient;

/** بعد كم من انتهاء الجلسة يُحذف صفّها — هامشٌ فوق `exp` التوكن الذي لا يُقبل بعده أصلاً. */
export const SESSION_ROW_RETENTION_DAYS = 7;

/** أقصى ما يحذفه تنظيفٌ واحد — يبقى الدخول الذي يستدعيه سريعاً. */
const PRUNE_BATCH = 200;

/**
 * جلسات الدخول (هجرة ١٠٤) — صفٌّ لكل دخول، ومعرّفه `sid` في التوكن.
 *
 * [SECURITY] كل استعلامٍ مقيَّد بـ`user_id` مع المعرّف: معرّفُ جلسةٍ لا يعمل على
 * حسابٍ غير صاحبه حتى لو ظهر في توكنٍ صالح التوقيع لحسابٍ آخر.
 *
 * ═══ الترتيب تحت التزامن ═══ الخروج والتجديد كلاهما `UPDATE` على الصفّ نفسه
 * بشرط `revoked_at IS NULL`. PostgreSQL يقفل الصفّ ويعيد تقييم الشرط على النسخة
 * الملتزَمة: خروجٌ سبق ⇒ يرى التجديد الصفّ مُبطلاً فلا يمدّ شيئاً (SESSION_REVOKED)؛
 * تجديدٌ سبق ⇒ يُبطل الخروجُ الصفَّ بعده، والتوكن المجدَّد يحمل المعرّف نفسه فيسقط
 * معه. في الحالتين لا يبقى توكنٌ صالح بعد خروجٍ نجح.
 */
export const authSessionRepo = {
  async create(
    db: Db,
    input: { id: string; userId: string; expiresAt: Date; legacyTokenSha256?: Buffer | null },
  ): Promise<void> {
    await db.query(
      `INSERT INTO auth_sessions (id, user_id, expires_at, legacy_token_sha256)
       VALUES ($1, $2, $3, $4)`,
      [input.id, input.userId, input.expiresAt, input.legacyTokenSha256 ?? null],
    );
  },

  /**
   * تمديد جلسةٍ حيّة — للتجديد ولتوكن تغيير كلمة المرور. `false` = الجلسة مُبطلة
   * أو ليست لهذا الحساب أو لا صفّ لها. الموعد لا يتراجع أبداً (`GREATEST`):
   * صفٌّ يُحذف بعد انتهائه لا يجوز أن ينتهي قبل آخر توكنٍ صدر له.
   */
  async extend(db: Db, input: { id: string; userId: string; expiresAt: Date }): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE auth_sessions
          SET expires_at = GREATEST(expires_at, $3), last_renewed_at = now()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [input.id, input.userId, input.expiresAt],
    );
    return (rowCount ?? 0) > 0;
  },

  /**
   * خروج جلسةٍ لها `sid`. `true` = أُبطلت الآن؛ `false` = كانت مُبطلة (أو لا صفّ) —
   * الخروج الثاني لا يغيّر شيئاً.
   */
  async revoke(db: Db, input: { id: string; userId: string }): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'logout'
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [input.id, input.userId],
    );
    return (rowCount ?? 0) > 0;
  },

  /**
   * خروج توكنٍ قديم بلا `sid` — بتجزئته. `revokedNow` = تغيّر شيءٌ الآن؛ الخروج
   * الثاني بالتوكن نفسه يجد الصفّ مُبطلاً فيعود `false` بلا كتابة.
   *
   * إن كان التوكن قد جُدِّد (صفٌّ حيّ بالتجزئة نفسها) يُبطَل ذلك الصفّ — والتوكن
   * المجدَّد معه: جهازٌ واحد، جلسةٌ واحدة. `expiresAt` هو `exp` الموثَّق للتوكن،
   * فلا يُحذف الصفّ قبل أن ينتهي التوكن الذي يرفضه.
   */
  async revokeLegacy(
    db: Db,
    input: { newId: string; userId: string; tokenSha256: Buffer; expiresAt: Date },
  ): Promise<{ sessionId: string | null; revokedNow: boolean }> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO auth_sessions (id, user_id, expires_at, legacy_token_sha256, revoked_at, revoked_reason)
       VALUES ($1, $2, $3, $4, now(), 'logout')
       ON CONFLICT (legacy_token_sha256) WHERE legacy_token_sha256 IS NOT NULL DO UPDATE
          SET revoked_at = now(), revoked_reason = 'logout',
              expires_at = GREATEST(auth_sessions.expires_at, EXCLUDED.expires_at)
        WHERE auth_sessions.revoked_at IS NULL AND auth_sessions.user_id = EXCLUDED.user_id
       RETURNING id`,
      [input.newId, input.userId, input.expiresAt, input.tokenSha256],
    );
    return { sessionId: rows[0]?.id ?? null, revokedNow: rows.length > 0 };
  },

  /**
   * تجديد توكنٍ قديم بلا `sid`: يصير له صفٌّ حيّ يحمل تجزئته. تجديدٌ ثانٍ للتوكن
   * القديم نفسه (ردٌّ ضاع، طلبان متزامنان) يعود إلى الصفّ نفسه — جلسةٌ واحدة لكل
   * توكن. `null` = التوكن خرج من قبل: لا تجديد.
   */
  async adoptLegacy(
    db: Db,
    input: { newId: string; userId: string; tokenSha256: Buffer; expiresAt: Date },
  ): Promise<string | null> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO auth_sessions (id, user_id, expires_at, legacy_token_sha256, last_renewed_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (legacy_token_sha256) WHERE legacy_token_sha256 IS NOT NULL DO UPDATE
          SET expires_at = GREATEST(auth_sessions.expires_at, EXCLUDED.expires_at),
              last_renewed_at = now()
        WHERE auth_sessions.revoked_at IS NULL AND auth_sessions.user_id = EXCLUDED.user_id
       RETURNING id`,
      [input.newId, input.userId, input.expiresAt, input.tokenSha256],
    );
    return rows[0]?.id ?? null;
  },

  /**
   * هل جلسة [id] حيّة؟ — بقفل `FOR SHARE` حتى نهاية المعاملة، لتسجيل جهاز إشعار:
   * خروجٌ يسبقه يُرى فيُرفض التسجيل، وخروجٌ يتأخّر ينتظره فيعطّل الجهاز الجديد.
   */
  async lockLive(tx: pg.PoolClient, input: { id: string; userId: string }): Promise<boolean> {
    const { rows } = await tx.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM auth_sessions WHERE id = $1 AND user_id = $2 FOR SHARE',
      [input.id, input.userId],
    );
    return rows.length > 0 && rows[0]!.revoked_at === null;
  },

  /** حذف صفوفٍ انتهت منذ [SESSION_ROW_RETENTION_DAYS] — توكناتها مرفوضة بانتهائها أصلاً. */
  async prune(db: Db): Promise<number> {
    // [STEP 95] أجهزة الجلسة تُعطَّل في الجملة نفسها قبل الحذف: `ON DELETE SET NULL`
    // كان سيجعلها «تسجيلاً أقدم من ١٠٤» فيستقبل هاتفُ جلسةٍ منتهيةٍ الدفعَ من جديد.
    const { rows } = await db.query<{ deleted: string }>(
      `WITH doomed AS (
         SELECT id FROM auth_sessions
          WHERE expires_at < now() - make_interval(days => $1)
          ORDER BY expires_at LIMIT $2
       ), customer_devices AS (
         UPDATE device_tokens SET is_active = FALSE
          WHERE session_id IN (SELECT id FROM doomed) AND is_active
       ), admin_devices AS (
         UPDATE admin_push_devices SET is_active = FALSE
          WHERE session_id IN (SELECT id FROM doomed) AND is_active
       ), deleted AS (
         DELETE FROM auth_sessions WHERE id IN (SELECT id FROM doomed) RETURNING 1
       )
       SELECT COUNT(*)::text AS deleted FROM deleted`,
      [SESSION_ROW_RETENTION_DAYS, PRUNE_BATCH],
    );
    return Number(rows[0]?.deleted ?? 0);
  },
};
