import type pg from 'pg';
import {
  LOGIN_THROTTLE_FORGET_AFTER_HOURS,
  backoffSecondsAfter,
} from '../domain/loginThrottle.js';

export type ThrottleClaim =
  | { allowed: true; attempt: number }
  | { allowed: false; retryAfterSeconds: number };

/**
 * عدّاد محاولات الدخول لكل رقم (097).
 *
 * [CRITICAL] المحاولة تُحجز **قبل** فحص كلمة المرور، في معاملةٍ قصيرة تقفل صفّ
 * الرقم (`FOR UPDATE`). مئة طلبٍ متوازٍ على رقمٍ واحد تُصفّ واحداً تلو الآخر،
 * وكلٌّ منها يرى ما حجزه سابقه — فلا تعبر دفعةٌ متوازية السقفَ قبل أن يُسجَّل
 * فشلها. التجزئة (bcrypt) تجري بعد المعاملة، خارج القفل.
 *
 * والمحاولة المرفوضة بالانتظار لا تُحتسب ولا تمدّ الانتظار: وإلا صار كلُّ طلب
 * مهاجمٍ أثناء الانتظار تمديداً له، أي قفلاً دائماً لصاحب الرقم.
 */
export const loginThrottleRepo = {
  async claim(client: pg.PoolClient, phoneKey: string): Promise<ThrottleClaim> {
    // [CRITICAL] إدراجٌ أو قفلٌ في **عبارةٍ واحدة**: `DO UPDATE` يقفل الصفّ ويعيده
    // دائماً. كانت إدراجاً بلا تحديث ثم `SELECT … FOR UPDATE` منفصلين — فدخولٌ
    // ناجح متزامن يحذف الصفّ بينهما (`clear`) فلا يعود صفّ (٥٠٠). كشفه اختبار
    // القبولات المتزامنة: خمسة مسؤولين يدخلون بالرقم نفسه معاً.
    const { rows } = await client.query<{
      attempts: number;
      stale: boolean;
      wait_seconds: number | null;
    }>(
      `INSERT INTO login_throttle AS t (phone_key, attempts, last_attempt_at)
       VALUES ($1, 0, now())
       ON CONFLICT (phone_key) DO UPDATE SET phone_key = t.phone_key
       RETURNING attempts,
                 last_attempt_at < now() - make_interval(hours => $2) AS stale,
                 CASE WHEN locked_until > now()
                      THEN ceil(extract(epoch FROM locked_until - now()))::int END AS wait_seconds`,
      [phoneKey, LOGIN_THROTTLE_FORGET_AFTER_HOURS],
    );
    const row = rows[0]!;
    if (row.wait_seconds !== null && row.wait_seconds > 0) {
      return { allowed: false, retryAfterSeconds: row.wait_seconds };
    }
    const attempt = (row.stale ? 0 : row.attempts) + 1;
    const backoff = backoffSecondsAfter(attempt);
    await client.query(
      `UPDATE login_throttle
          SET attempts = $2,
              last_attempt_at = now(),
              locked_until = CASE WHEN $3::int > 0 THEN now() + make_interval(secs => $3) END
        WHERE phone_key = $1`,
      [phoneKey, attempt, backoff],
    );
    return { allowed: true, attempt };
  },

  /** دخولٌ ناجح: العدّاد يُمحى، فالخطأ القديم لا يُحتسب على الزبون لاحقاً. */
  async clear(db: pg.Pool | pg.PoolClient, phoneKey: string): Promise<void> {
    await db.query('DELETE FROM login_throttle WHERE phone_key = $1', [phoneKey]);
  },

  /** تنظيف الصفوف المنسيّة (يومان بلا محاولة) — تستدعيه جدولة الخادم. */
  async purgeStale(db: pg.Pool | pg.PoolClient): Promise<number> {
    const { rowCount } = await db.query(
      `DELETE FROM login_throttle
        WHERE last_attempt_at < now() - make_interval(hours => $1)
          AND (locked_until IS NULL OR locked_until < now())`,
      [LOGIN_THROTTLE_FORGET_AFTER_HOURS * 2],
    );
    return rowCount ?? 0;
  },
};
