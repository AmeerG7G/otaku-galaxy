import type pg from 'pg';
import { config } from '../config/index.js';
import { withTransaction } from '../database/pool.js';
import { BIRTHDAY_DISCOUNT_PERCENT } from '../domain/birthday.js';
import { renderNotification } from '../domain/notificationTemplates.js';
import { notificationRepo } from '../repositories/notificationsRepo.js';
import { userRepo } from '../repositories/userRepo.js';

/**
 * عيد الميلاد: منح المكافأة وإشعار صاحبها (STEP 96، هجرة ١٠٦).
 *
 * ═══════════════ من يُشعَر ═══════════════
 *
 * بالضبط من يحسم له `birthdayRepo.status` الآن `rewardAvailable` — لا قاعدةٌ
 * ثانية تَعِد بما لا يُصرف عند الدفع:
 *   • زبونٌ موافَقٌ عليه (`phone_verified_at`) غير موقوف ولا محذوف؛
 *   • يومُه وشهرُه = اليوم بتقويم المتجر (`config.storeTimezone`)، تطابقاً تامّاً
 *     كما في `status` (مواليد ٢٩ شباط بلا خصمٍ في السنة البسيطة — قرارٌ معلّق
 *     عند المالك، لا يُحسم هنا)؛
 *   • استلم طلباً واحداً على الأقل (شرط فتح الميزة)؛
 *   • لم يستعمل خصم هذه السنة (قد يطلب قبل أن يدور العمل).
 * ويُزاد شرطُ الساعة `notifyFromHour` وحده: لا رنين في منتصف الليل. الخصم صالحٌ
 * من أوّل اليوم سواءٌ أُرسل الإشعار أم تأخّر.
 *
 * ═══════════════ مرّةٌ واحدة مهما أُعيد ═══════════════
 *
 * المنح والإشعار وربطهما في معاملةٍ واحدة: لا منحَ بلا إشعار ولا العكس. القيد
 * `UNIQUE (user_id, reward_year)` هو الحارس — نسختان من الخادم في الدقيقة
 * نفسها: الثانية تنتظر قفل الفهرس ثم `ON CONFLICT DO NOTHING` فلا تُشعر.
 * فشلُ دورةٍ يُرجع المعاملة كلها فتلتقطها الدورة التالية.
 *
 * التفضيل `birthday` يحكم **الدفع** وحده (`PREF_FOR_TYPE`)، كسائر الأنواع: السجلّ
 * داخل التطبيق يُكتب دائماً — هو ما يفتح شاشة الهدية.
 */
export async function grantDueBirthdayRewards(
  options: {
    batchSize?: number;
    notifyFromHour?: number;
    timezone?: string;
  } = {},
): Promise<number> {
  const batchSize = Math.max(1, Math.trunc(options.batchSize ?? config.birthdayRewards.batchSize));
  const notifyFromHour = options.notifyFromHour ?? config.birthdayRewards.notifyFromHour;
  const timezone = options.timezone ?? config.storeTimezone;

  return withTransaction(async (tx) => {
    const granted = await insertDueGrants(tx, { batchSize, notifyFromHour, timezone });
    for (const grant of granted) {
      const locale = await userRepo.localeOf(tx, grant.user_id);
      const notification = await notificationRepo.create(tx, {
        userId: grant.user_id,
        type: 'birthday',
        ...renderNotification('birthday', locale),
      });
      await tx.query('UPDATE birthday_rewards SET notification_id = $2 WHERE id = $1', [
        grant.id,
        notification.id,
      ]);
    }
    return granted.length;
  });
}

async function insertDueGrants(
  tx: pg.PoolClient,
  options: { batchSize: number; notifyFromHour: number; timezone: string },
) {
  const { rows } = await tx.query<{ id: string; user_id: string }>(
    `WITH k AS (SELECT (now() AT TIME ZONE $1) AS local_now),
          due AS (
            SELECT u.id AS user_id,
                   k.local_now::date AS birthday_on,
                   EXTRACT(YEAR FROM k.local_now)::int AS reward_year
              FROM users u, k
             WHERE u.role = 'customer'
               AND u.phone_verified_at IS NOT NULL
               AND u.is_active = TRUE
               AND u.birth_day = EXTRACT(DAY FROM k.local_now)::int
               AND u.birth_month = EXTRACT(MONTH FROM k.local_now)::int
               AND EXTRACT(HOUR FROM k.local_now)::int >= $2
               AND EXISTS (SELECT 1 FROM orders o
                            WHERE o.user_id = u.id AND o.status = 'COMPLETED')
               AND NOT EXISTS (SELECT 1 FROM birthday_discount_usage b
                                WHERE b.user_id = u.id
                                  AND b.used_year = EXTRACT(YEAR FROM k.local_now)::int)
               AND NOT EXISTS (SELECT 1 FROM birthday_rewards r
                                WHERE r.user_id = u.id
                                  AND r.reward_year = EXTRACT(YEAR FROM k.local_now)::int)
             ORDER BY u.id
             LIMIT $3
          )
     INSERT INTO birthday_rewards (user_id, reward_year, birthday_on, discount_percent)
     SELECT user_id, reward_year, birthday_on, $4 FROM due
     ON CONFLICT (user_id, reward_year) DO NOTHING
     RETURNING id, user_id`,
    [options.timezone, options.notifyFromHour, options.batchSize, BIRTHDAY_DISCOUNT_PERCENT],
  );
  return rows;
}

/**
 * يشغّل الفحص الدوري ويعيد دالة إيقاف — من `server.ts` وحده، لا من
 * `createApp()`، حتى لا يعمل في الخلفية أثناء الاختبارات.
 */
export function startBirthdayRewardScheduler(
  intervalMs = config.birthdayRewards.intervalMs,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // دفعاتٌ حتى ينفد المستحقّ (يوم ميلادٍ لآلاف الزبائن لا ينتظر دورات).
      let total = 0;
      for (let round = 0; round < 50; round += 1) {
        const granted = await grantDueBirthdayRewards();
        total += granted;
        if (granted < config.birthdayRewards.batchSize) break;
      }
      if (total > 0) console.log(`[birthday] مُنحت ${total} مكافأة ميلاد وأُشعر أصحابها`);
    } catch (error) {
      console.error('[birthday] فشلت دورة الميلاد:', error);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
