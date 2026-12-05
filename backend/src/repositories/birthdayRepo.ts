import type pg from 'pg';
import { BIRTHDAY_DISCOUNT_PERCENT } from '../domain/birthday.js';
import { type BirthdayStatusDto } from '../types/index.js';

type BirthdayRow = {
  birth_day: number | null;
  birth_month: number | null;
  is_birthday_today: boolean;
  completed_orders: string;
  used_this_year: string;
  day_ends_at: Date;
  used_order_id: string | null;
  used_amount: string | null;
  used_at: Date | null;
};

/**
 * «اليوم» بتقويم المتجر — التعبير نفسه الذي تستعمله قوائم الإدارة
 * (`userRepo`/`audienceRepo`)، فلا يختلف الزبون والمسؤول على تاريخ عيدٍ واحد.
 *
 * [CRITICAL] كان هذا الملف وحده يقيس «اليوم» بساعة عملية Node
 * (`new Date().getDate()`) وسنةَ الاستهلاك بـ`now()` بمنطقة جلسة القاعدة،
 * بينما توثّق `config.storeTimezone` أن كل استعلام ميلاد يمرّ بها. خادمٌ
 * بـUTC كان ينكر على الزبون عيده من منتصف الليل حتى الثالثة فجراً ببغداد
 * ويمنحه إيّاه في الساعات الثلاث التالية لليوم — وخصمُ الميلاد يُحسم هنا.
 */
// `$3` لحظةٌ مرجعية تمرّرها الاختبارات وحدها (٢٨ شباط في سنة بسيطة)؛ غيابها = الآن.
const STORE_TODAY = `(COALESCE($3::timestamptz, now()) AT TIME ZONE $2)`;

export const birthdayRepo = {
  /**
   * حالة عيد الميلاد محسوبة كلياً على الخادم:
   * - `unlocked` من وجود طلب مكتمل واحد على الأقل.
   * - `rewardAvailable` من اليوم الحالي (بتقويم `timezone`) + غياب استهلاك
   *   لهذه السنة (بالتقويم نفسه).
   */
  async status(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    timezone: string,
    at: Date | null = null,
  ): Promise<BirthdayStatusDto> {
    const { rows } = await db.query<BirthdayRow>(
      `SELECT u.birth_day,
              u.birth_month,
              -- يوم العيد هذه السنة بالدالة نفسها التي تحسب بها اللوحة «العيد
              -- القادم» (026): مواليد ٢٩ شباط يحتفلون في ٢٨ منه في السنة غير
              -- الكبيسة (STEP 98، قرار المالك).
              (u.birth_day IS NOT NULL
                 AND safe_birthday_date(EXTRACT(YEAR FROM ${STORE_TODAY})::int, u.birth_month, u.birth_day)
                     = (${STORE_TODAY})::date) AS is_birthday_today,
              (SELECT COUNT(*)::text FROM orders o
                WHERE o.user_id = u.id AND o.status = 'COMPLETED') AS completed_orders,
              (SELECT COUNT(*)::text FROM birthday_discount_usage b
                WHERE b.user_id = u.id
                  AND b.used_year = EXTRACT(YEAR FROM ${STORE_TODAY})::int) AS used_this_year,
              -- نهاية اليوم بتقويم المتجر، لحظةً مطلقة (STEP 96).
              ((date_trunc('day', ${STORE_TODAY}) + interval '1 day') AT TIME ZONE $2) AS day_ends_at,
              used.order_id AS used_order_id,
              used.amount::text AS used_amount,
              used.created_at AS used_at
         FROM users u
         LEFT JOIN birthday_discount_usage used
                ON used.user_id = u.id
               AND used.used_year = EXTRACT(YEAR FROM ${STORE_TODAY})::int
        WHERE u.id = $1`,
      [userId, timezone, at],
    );

    const row = rows[0];
    if (!row) {
      return {
        unlocked: false,
        day: null,
        month: null,
        hasBirthday: false,
        isBirthdayToday: false,
        rewardAvailable: false,
        discountPercent: BIRTHDAY_DISCOUNT_PERCENT,
        validUntil: null,
        usedThisYear: null,
      };
    }

    const hasBirthday = row.birth_day !== null && row.birth_month !== null;
    const isBirthdayToday = hasBirthday && row.is_birthday_today === true;

    return {
      unlocked: Number(row.completed_orders) > 0,
      day: row.birth_day,
      month: row.birth_month,
      hasBirthday,
      isBirthdayToday,
      rewardAvailable: isBirthdayToday && Number(row.used_this_year) === 0,
      discountPercent: BIRTHDAY_DISCOUNT_PERCENT,
      validUntil: isBirthdayToday ? new Date(row.day_ends_at).toISOString() : null,
      usedThisYear:
        row.used_order_id === null
          ? null
          : {
              orderId: row.used_order_id,
              amount: Number(row.used_amount),
              usedAt: new Date(row.used_at!).toISOString(),
            },
    };
  },

  /** يُضبط مرة واحدة فقط — الشرط في SQL يمنع التعديل لاحقاً. */
  async setBirthday(db: pg.Pool | pg.PoolClient, userId: string, day: number, month: number) {
    const { rowCount } = await db.query(
      `UPDATE users
          SET birth_day = $2, birth_month = $3, birthday_set_at = now()
        WHERE id = $1 AND birth_day IS NULL AND birth_month IS NULL`,
      [userId, day, month],
    );
    return (rowCount ?? 0) > 0;
  },

  /**
   * تسجيل استهلاك الخصم. القيد الفريد (user_id, used_year) هو ما يمنع
   * الاستخدام مرتين في نفس السنة — لا يُعتمد على أي شرط في الواجهة.
   */
  async consume(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    orderId: string,
    amount: number,
    timezone: string,
  ) {
    // السنة بالتقويم نفسه الذي حكم على «اليوم» في [status]، وإلا اختلف
    // فحصُ الأهلية عن مفتاح الاستهلاك حول رأس السنة.
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO birthday_discount_usage (user_id, order_id, used_year, amount)
       VALUES ($1, $2, EXTRACT(YEAR FROM (now() AT TIME ZONE $4))::int, $3)
       ON CONFLICT (user_id, used_year) DO NOTHING
       RETURNING id`,
      [userId, orderId, amount, timezone],
    );
    return rows.length > 0;
  },

  /**
   * سجلّ مكافآت الميلاد للّوحة (STEP 96): المنح، والإشعار ودفعه، والاستعمال.
   *
   * الحالة مشتقّة لا مخزّنة: «استُعملت» = صفٌّ في `birthday_discount_usage`
   * بالسنة نفسها، «انتهت» = انقضى `birthday_on` بتقويم المتجر بلا استعمال،
   * وإلا «متاحة». الدفع من `push_outbox` كما هو — لا «وصل» يُدّعى.
   */
  async listForAdmin(
    db: pg.Pool | pg.PoolClient,
    options: {
      page: number;
      limit: number;
      status?: 'available' | 'redeemed' | 'expired';
      timezone: string;
    },
  ) {
    const statusExpr = `CASE
        WHEN used.id IS NOT NULL THEN 'redeemed'
        WHEN r.birthday_on < (now() AT TIME ZONE $1)::date THEN 'expired'
        ELSE 'available'
      END`;
    const values: unknown[] = [options.timezone];
    let where = '';
    if (options.status) {
      values.push(options.status);
      where = `WHERE ${statusExpr} = $${values.length}`;
    }
    const base = `FROM birthday_rewards r
        JOIN users u ON u.id = r.user_id
        LEFT JOIN birthday_discount_usage used
               ON used.user_id = r.user_id AND used.used_year = r.reward_year
        LEFT JOIN notifications n ON n.id = r.notification_id
        LEFT JOIN push_outbox o ON o.notification_id = r.notification_id AND o.audience = 'customer'
        ${where}`;
    const pageValues = [...values, options.limit, (options.page - 1) * options.limit];
    const [{ rows }, count, summary] = await Promise.all([
      db.query<{
        id: string;
        user_id: string;
        username: string;
        phone: string;
        reward_year: number;
        birthday_on: string;
        discount_percent: number;
        created_at: Date;
        status: 'available' | 'redeemed' | 'expired';
        notification_id: string | null;
        notification_read: boolean | null;
        push_status: string | null;
        push_error: string | null;
        used_order_id: string | null;
        used_amount: string | null;
        used_at: Date | null;
      }>(
        `SELECT r.id, r.user_id, u.username, u.phone, r.reward_year,
                to_char(r.birthday_on, 'YYYY-MM-DD') AS birthday_on,
                r.discount_percent, r.created_at, ${statusExpr} AS status,
                r.notification_id, (n.read_at IS NOT NULL) AS notification_read,
                o.status AS push_status, o.last_error AS push_error,
                used.order_id AS used_order_id, used.amount::text AS used_amount,
                used.created_at AS used_at
           ${base}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
        pageValues,
      ),
      // بلا ترشيح لا يَرِد `$1` في الاستعلام، فلا يُمرَّر.
      db.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${base}`, options.status ? values : []),
      db.query<{ status: string; total: string }>(
        `SELECT ${statusExpr} AS status, COUNT(*)::text AS total
           FROM birthday_rewards r
           LEFT JOIN birthday_discount_usage used
                  ON used.user_id = r.user_id AND used.used_year = r.reward_year
          GROUP BY 1`,
        [options.timezone],
      ),
    ]);
    const totals = { available: 0, redeemed: 0, expired: 0 };
    for (const row of summary.rows) {
      totals[row.status as keyof typeof totals] = Number(row.total);
    }
    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        username: row.username,
        phone: row.phone,
        rewardYear: row.reward_year,
        birthdayOn: row.birthday_on,
        discountPercent: row.discount_percent,
        createdAt: new Date(row.created_at).toISOString(),
        status: row.status,
        notification: row.notification_id
          ? {
              id: row.notification_id,
              read: row.notification_read === true,
              push: row.push_status ? { status: row.push_status, lastError: row.push_error } : null,
            }
          : null,
        redemption: row.used_order_id
          ? {
              orderId: row.used_order_id,
              amount: Number(row.used_amount),
              usedAt: new Date(row.used_at!).toISOString(),
            }
          : null,
      })),
      total: Number(count.rows[0]?.total ?? 0),
      page: options.page,
      limit: options.limit,
      summary: totals,
    };
  },
};
