import type pg from 'pg';
import type { AdminSection } from '../domain/adminPermissions.js';
import type { AdminDevicePlatform } from './adminPushRepo.js';

/**
 * صندوق الدفع الصادر (هجرة ٠٧٠) — ما تلتقطه `pushOutboxJob`.
 *
 * صفوف الزبون يكتبها زناد `notifications` وحده. صفوف المسؤول يكتبها
 * `enqueueAdminEvent` هنا، داخل معاملة الحدث (طلبٌ جديد، طلب حساب، طلب توفّر).
 */

export type PushAudience = 'customer' | 'admin';

export interface OutboxRow {
  id: string;
  audience: PushAudience;
  user_id: string;
  notification_id: string | null;
  event_key: string | null;
  title: string;
  body: string;
  data: Record<string, unknown>;
  attempts: number;
  /** [STEP 97] بصمات SHA-256 لرموز قبلت FCM الرسالة لها في محاولة سابقة (107). */
  accepted_token_hashes: string[];
}

/** أحداث المسؤول، والقسم الذي يلزم امتلاكه لتلقّيها. */
export const ADMIN_PUSH_EVENTS = {
  new_order: 'orders',
  account_request: 'account_requests',
  restock_request: 'restock',
  /** تعذّر فتح بيع منتجٍ مجدول (100). */
  product_schedule: 'products',
} as const satisfies Record<string, AdminSection>;

export type AdminPushEvent = keyof typeof ADMIN_PUSH_EVENTS;

export const ADMIN_PUSH_EVENT_KEYS = Object.keys(ADMIN_PUSH_EVENTS) as AdminPushEvent[];

/**
 * مدّة الحجز: الصفّ الملتقَط يصير «مستحقاً» ثانيةً بعدها. عمليةٌ ماتت أثناء
 * الإرسال لا تُضيّع الإشعار — يلتقطه دورٌ لاحق (مع احتمال تكرارٍ نادر، وهو
 * أهون من ضياع تنبيه طلبٍ جديد).
 */
export const CLAIM_LEASE_SECONDS = 120;

/** هوية الالتقاط: المعرّف وعدد المحاولات لحظة الالتقاط (حارس الحسم). */
export type ClaimedRef = Pick<OutboxRow, 'id' | 'attempts'>;

/** نتيجة الإرسال لكل جهاز: قبلتها FCM / رفضت الرمز / عطلٌ عابر. */
export interface DeviceCounts {
  accepted: number;
  invalid: number;
  transient: number;
}

const NO_DEVICES: DeviceCounts = { accepted: 0, invalid: 0, transient: 0 };

/**
 * جهاز زبونٍ يُرسَل إليه — شرطٌ واحد للإرسال ولمعاينة الجمهور في اللوحة.
 *
 * [STEP 95] جهازٌ مربوطٌ بجلسة (١٠٤) يستقبل ما دامت حيّة: جلسةٌ أُبطلت أو انتهت
 * لا تُرنّ هاتفاً حتى لو فات إلغاءَ تسجيله شيء. بلا جلسة = تسجيلٌ أقدم من ١٠٤
 * يبقى كما كان (والجلسات المحذوفة تُعطِّل أجهزتها قبل حذفها — authSessionRepo.prune).
 */
export function liveCustomerDevice(alias: string): string {
  return `${alias}.is_active
          AND (${alias}.session_id IS NULL OR EXISTS (
                SELECT 1 FROM auth_sessions s
                 WHERE s.id = ${alias}.session_id AND s.revoked_at IS NULL AND s.expires_at > now()))`;
}

/** [STEP 97] جهاز زبونٍ كما تعرضه اللوحة — بلا رمز المزوّد. */
export interface CustomerDeviceView {
  id: string;
  platform: string;
  /** يصله الدفع الآن: مفعّل ومرتبط بجلسةٍ حيّة (أو قديمٌ بلا جلسة). */
  reachable: boolean;
  /** سبب عدم الوصول: `inactive` (عُطّل: خروج، رمز ميت، خامل) أو `session_ended`. */
  reason: 'inactive' | 'session_ended' | null;
  lastSeenAt: string;
  createdAt: string;
}

export interface CustomerPushView {
  id: string;
  type: string | null;
  title: string;
  status: string;
  attempts: number;
  lastError: string | null;
  devicesAccepted: number | null;
  createdAt: string;
  sentAt: string | null;
}

/** جهاز مسؤولٍ مستحقّ للإرسال: رمزه ومنصّته (تحدّد شكل الرسالة). */
export interface AdminPushTarget {
  token: string;
  platform: AdminDevicePlatform;
}

export const pushOutboxRepo = {
  /**
   * [STEP 97] أجهزة الزبون وآخر دفعاته — لدعم «لماذا لم يصله الإشعار؟».
   * لا يُعاد الرمز ولا جزءٌ منه: معرّف الصفّ يكفي للتمييز بين الأجهزة.
   */
  async customerDevices(db: pg.Pool | pg.PoolClient, userId: string): Promise<CustomerDeviceView[]> {
    const { rows } = await db.query<CustomerDeviceView>(
      `SELECT d.id::text AS id, d.platform,
              (${liveCustomerDevice('d')}) AS reachable,
              CASE WHEN NOT d.is_active THEN 'inactive'
                   WHEN NOT (${liveCustomerDevice('d')}) THEN 'session_ended' END AS reason,
              d.last_seen_at AS "lastSeenAt", d.created_at AS "createdAt"
         FROM device_tokens d
        WHERE d.user_id = $1
        ORDER BY (${liveCustomerDevice('d')}) DESC, d.last_seen_at DESC
        LIMIT 20`,
      [userId],
    );
    return rows;
  },

  async recentCustomerPushes(db: pg.Pool | pg.PoolClient, userId: string, limit = 10): Promise<CustomerPushView[]> {
    const { rows } = await db.query<CustomerPushView>(
      `SELECT o.id::text AS id, o.data->>'type' AS type, o.title, o.status, o.attempts,
              o.last_error AS "lastError", o.devices_accepted AS "devicesAccepted",
              o.created_at AS "createdAt", o.sent_at AS "sentAt"
         FROM push_outbox o
        WHERE o.user_id = $1 AND o.audience = 'customer'
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT $2`,
      [userId, limit],
    );
    return rows;
  },

  /**
   * التقاط دفعةٍ مستحقّة وحجزها — في معاملةٍ قصيرة لا تمتدّ إلى الشبكة.
   *
   * `FOR UPDATE SKIP LOCKED` يجعل نسختين من المهمّة (أو خادمين) تلتقطان صفوفاً
   * مختلفة، ودفعُ `next_attempt_at` إلى ما بعد الحجز يمنع التقاط الصفّ نفسه
   * ثانيةً بينما الإرسال جارٍ خارج المعاملة.
   */
  async claimDue(db: pg.Pool | pg.PoolClient, limit: number): Promise<OutboxRow[]> {
    const { rows } = await db.query<OutboxRow>(
      `UPDATE push_outbox o
          SET attempts = o.attempts + 1,
              next_attempt_at = now() + make_interval(secs => $2)
        WHERE o.id IN (
          SELECT id FROM push_outbox
           WHERE status = 'pending' AND next_attempt_at <= now()
           ORDER BY next_attempt_at, id
           LIMIT $1
           FOR UPDATE SKIP LOCKED
        )
        RETURNING o.id::text AS id, o.audience, o.user_id, o.notification_id, o.event_key,
                  o.title, o.body, o.data, o.attempts, o.accepted_token_hashes`,
      [limit, CLAIM_LEASE_SECONDS],
    );
    return rows;
  },

  /*
   * ═══ الحسم المحروس ═══
   *
   * [CRITICAL] كل حسمٍ مشروطٌ بـ`status = 'pending' AND attempts = <عدد الالتقاط>`.
   * عاملٌ انتهت مهلة حجزه فالتقط عاملٌ آخر الصفّ (فارتفع `attempts`) لا يستطيع أن
   * يكتب نتيجته فوق نتيجة الآخر — يعيد `false` ولا يُعدّ في أي ملخّص. فلا حسمٌ
   * مزدوج، ولا عدٌّ مزدوج في التاريخ الدائم.
   */

  async markSent(db: pg.Pool | pg.PoolClient, row: ClaimedRef, devices: DeviceCounts, note: string | null = null) {
    const { rowCount } = await db.query(
      `UPDATE push_outbox
          SET status = 'sent', sent_at = now(), last_error = $3,
              devices_accepted = $4, devices_invalid = $5, devices_transient = $6
        WHERE id = $1 AND status = 'pending' AND attempts = $2`,
      [row.id, row.attempts, note, devices.accepted, devices.invalid, devices.transient],
    );
    return rowCount === 1;
  },

  async markSkipped(db: pg.Pool | pg.PoolClient, row: ClaimedRef, reason: string) {
    const { rowCount } = await db.query(
      `UPDATE push_outbox SET status = 'skipped', last_error = $3
        WHERE id = $1 AND status = 'pending' AND attempts = $2`,
      [row.id, row.attempts, reason],
    );
    return rowCount === 1;
  },

  async markFailed(db: pg.Pool | pg.PoolClient, row: ClaimedRef, reason: string, devices: DeviceCounts = NO_DEVICES) {
    const { rowCount } = await db.query(
      `UPDATE push_outbox
          SET status = 'failed', last_error = $3,
              devices_accepted = $4, devices_invalid = $5, devices_transient = $6
        WHERE id = $1 AND status = 'pending' AND attempts = $2`,
      [row.id, row.attempts, reason, devices.accepted, devices.invalid, devices.transient],
    );
    return rowCount === 1;
  },

  /**
   * إعادة المحاولة لاحقاً — الصفّ يبقى معلَّقاً وموعده يتباعد.
   *
   * [STEP 97] `acceptedHashes`: بصمات رموز قبلتها FCM في هذه المحاولة — تُضاف إلى
   * ما سبق فلا تُرسل إليها المحاولة التالية مرةً ثانية.
   */
  async scheduleRetry(
    db: pg.Pool | pg.PoolClient,
    row: ClaimedRef,
    delaySeconds: number,
    reason: string,
    acceptedHashes: string[] = [],
  ) {
    const { rowCount } = await db.query(
      `UPDATE push_outbox
          SET next_attempt_at = now() + make_interval(secs => $3), last_error = $4,
              accepted_token_hashes = ARRAY(
                SELECT DISTINCT h FROM unnest(accepted_token_hashes || $5::text[]) AS h ORDER BY h)
        WHERE id = $1 AND status = 'pending' AND attempts = $2`,
      [row.id, row.attempts, delaySeconds, reason, acceptedHashes],
    );
    return rowCount === 1;
  },

  /**
   * إعادة صفوفٍ التُقطت ولم تُعالَج (انقضت ميزانية الدور) — بلا استهلاك محاولة.
   * تعود مستحقّةً فوراً ليلتقطها الدور التالي.
   */
  async releaseClaim(db: pg.Pool | pg.PoolClient, rows: ClaimedRef[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { rowCount } = await db.query(
      `UPDATE push_outbox o
          SET attempts = o.attempts - 1, next_attempt_at = now()
         FROM unnest($1::bigint[], $2::int[]) AS r(id, attempts)
        WHERE o.id = r.id AND o.status = 'pending' AND o.attempts = r.attempts`,
      [rows.map((r) => r.id), rows.map((r) => r.attempts)],
    );
    return rowCount ?? 0;
  },

  /**
   * المحسوم **الملخَّص** الأقدم من المدّة يُحذف — الصندوق ليس أرشيفاً، والتاريخ
   * الدائم في `notification_daily_stats`.
   *
   * [CRITICAL] صفٌّ لم يُلخَّص (`rolled_up_at IS NULL`) لا يُحذف أبداً، مهما قدُم:
   * حذفه قبل التلخيص كان يمحو تاريخ الدفع (كما كان قبل STEP 67).
   */
  async purgeFinished(db: pg.Pool | pg.PoolClient, olderThanDays: number): Promise<number> {
    const { rowCount } = await db.query(
      `DELETE FROM push_outbox
        WHERE status <> 'pending' AND rolled_up_at IS NOT NULL
          AND created_at < now() - make_interval(days => $1)`,
      [olderThanDays],
    );
    return rowCount ?? 0;
  },

  /**
   * حدثٌ إداري — صفٌّ لكل مسؤولٍ يستحقّه، في معاملة الحدث.
   *
   * [SECURITY] المستحقّ: مسؤولٌ فعّال، أعلى أو يملك قسم الحدث، لم يُطفئ الحدث
   * في تفضيلاته، وله جهازٌ مسجَّل في `admin_push_devices` جلستُه لم تنتهِ (٠٨٢).
   * لا صفّ لمن لا جهاز له — فلا يتراكم الصندوق بما لا يُرسَل أبداً. والزبون لا
   * يطابق شرط الدور.
   */
  async enqueueAdminEvent(
    db: pg.Pool | pg.PoolClient,
    input: {
      event: AdminPushEvent;
      title: string;
      body: string;
      data: Record<string, string>;
    },
  ): Promise<number> {
    const section = ADMIN_PUSH_EVENTS[input.event];
    const { rowCount } = await db.query(
      `INSERT INTO push_outbox (audience, user_id, event_key, title, body, data)
       SELECT 'admin', u.id, $1, $2, $3, $4::jsonb
         FROM users u
        WHERE u.role = 'admin'
          AND u.is_active
          AND (u.is_super_admin OR $5 = ANY(u.admin_permissions))
          AND COALESCE((SELECT p.enabled FROM admin_notification_prefs p
                         WHERE p.user_id = u.id AND p.key = $1), TRUE)
          AND EXISTS (SELECT 1 FROM admin_push_devices d
                       WHERE d.user_id = u.id AND d.is_active AND d.session_expires_at > now())`,
      [input.event, input.title, input.body, JSON.stringify({ ...input.data, event: input.event }), section],
    );
    return rowCount ?? 0;
  },

  /**
   * رموز أجهزة الزبون — من `device_tokens` وحده، ولزبونٍ فعّال فقط.
   *
   * [SECURITY] حسابٌ موقوف لا يستقبل دفعاً ولو بقي له رمزٌ نشط (كما أجهزة
   * المسؤولين)؛ الإيقاف يعطّل رموزه أيضاً، وهذا حاجزٌ ثانٍ.
   */
  async customerTokens(db: pg.Pool | pg.PoolClient, userId: string): Promise<string[]> {
    const { rows } = await db.query<{ token: string }>(
      `SELECT d.token FROM device_tokens d
         JOIN users u ON u.id = d.user_id AND u.role = 'customer' AND u.is_active
        WHERE d.user_id = $1 AND ${liveCustomerDevice('d')}`,
      [userId],
    );
    return rows.map((row) => row.token);
  },

  /**
   * رموزٌ لم يؤكّدها تطبيقها منذ مدّة تُعطَّل (لا تُحذف). التطبيق يعيد تسجيل رمزه
   * عند كل دخول، فالرمز الصامت ستين يوماً لم يعد في جهازٍ يُستعمل.
   */
  async deactivateStaleCustomerTokens(db: pg.Pool | pg.PoolClient, olderThanDays: number): Promise<number> {
    const { rowCount } = await db.query(
      `UPDATE device_tokens SET is_active = FALSE
        WHERE is_active AND last_seen_at < now() - make_interval(days => $1)`,
      [olderThanDays],
    );
    return rowCount ?? 0;
  },

  /**
   * رموز أجهزة المسؤول — من `admin_push_devices` وحده، ولمسؤولٍ فعّال فقط.
   *
   * [SECURITY] وجهازٍ جلستُه لم تنتهِ (هجرة ٠٨٢): متصفّحٌ انتهت جلسته واللوحة
   * مغلقة لا يستقبل بيانات الزبائن — ولو أُدرج صفّه والجلسة صالحة. `NULL`
   * (صفٌّ قبل ٠٨٢) لا يطابق: يُرسَل إليه بعد أن تعيد اللوحة تسجيله.
   */
  /**
   * أجهزة المسؤول المرسَل إليها الآن مع منصّتها: متصفّح اللوحة (`web`) يأخذ رسالة
   * بيانات يعرضها عامل الخدمة، وتطبيق «إشعارات الإدارة» على أندرويد يأخذ إشعاراً
   * يعرضه النظام ولو كان التطبيق مغلقاً. الشروط نفسها لكل منصّة: حسابٌ مسؤولٌ
   * نشط، وجهازٌ نشط، وجلسة تسجيله لم تنتهِ (هجرة ٠٨٢).
   */
  async adminDevices(db: pg.Pool | pg.PoolClient, userId: string): Promise<AdminPushTarget[]> {
    const { rows } = await db.query<AdminPushTarget>(
      `SELECT d.token, d.platform FROM admin_push_devices d
         JOIN users u ON u.id = d.user_id AND u.role = 'admin' AND u.is_active
        WHERE d.user_id = $1 AND d.is_active AND d.session_expires_at > now()
        ORDER BY d.created_at, d.id`,
      [userId],
    );
    return rows;
  },

  async adminTokens(db: pg.Pool | pg.PoolClient, userId: string): Promise<string[]> {
    return (await pushOutboxRepo.adminDevices(db, userId)).map((device) => device.token);
  },

  async deactivateCustomerTokens(db: pg.Pool | pg.PoolClient, tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    const { rowCount } = await db.query(
      'UPDATE device_tokens SET is_active = FALSE WHERE token = ANY($1::text[]) AND is_active',
      [tokens],
    );
    return rowCount ?? 0;
  },

  async deactivateAdminTokens(db: pg.Pool | pg.PoolClient, tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    const { rowCount } = await db.query(
      'UPDATE admin_push_devices SET is_active = FALSE WHERE token = ANY($1::text[]) AND is_active',
      [tokens],
    );
    return rowCount ?? 0;
  },
};
