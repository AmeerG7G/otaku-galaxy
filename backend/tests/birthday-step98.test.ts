import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config/index.js';
import { db, withTransaction } from '../src/database/pool.js';
import { BIRTHDAY_DISCOUNT_PERCENT } from '../src/domain/birthday.js';
import { grantDueBirthdayRewards } from '../src/jobs/birthdayRewardJob.js';
import { dispatchPushOutbox } from '../src/jobs/pushOutboxJob.js';
import { birthdayRepo } from '../src/repositories/birthdayRepo.js';
import type { PushMessage, PushProvider } from '../src/services/push/index.js';
import {
  api,
  createAdminUser,
  purgeTestUsers,
  registerAndLogin,
  seedTestCatalog,
  storeToday,
} from './helpers.js';

/**
 * STEP 98 — قواعد مكافأة الميلاد كما أقرّها المالك (2026-12-05):
 *   • ٥٪ على طلبٍ واحد، بعد أول طلبٍ مُستلَم، تلقائياً عند الدفع، يوم الميلاد
 *     وحده بتوقيت بغداد؛ إشعارٌ عند 09:00 بغداد.
 *   • مواليد ٢٩ شباط ⇒ ٢٨ شباط في السنة البسيطة.
 *   • الطلب الذي استعمل المكافأة إن رُفض ⇒ المكافأة **مفقودةٌ نهائياً** — لا
 *     تُرجَع ولا تُتاح ثانيةً (منعاً للتلاعب)، والحارس على الخادم داخل المعاملة.
 * ورسائل المسؤول المكتوبة بيده عربيةٌ فقط تصل كما كُتبت حتى لواجهةٍ كردية.
 */

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const SCHEMA_2 = { 'X-Notification-Schema': '2' };

let adminToken: string;
let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
let productId: string;

beforeAll(async () => {
  catalog = await seedTestCatalog();
  adminToken = await createAdminUser();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (name, description, price, category_id, subcategory_id, stock)
     VALUES ('ميلاد ٩٨ ' || gen_random_uuid(), 'وصف', 20000, $1, $2, 1000) RETURNING id`,
    [catalog.categoryId, catalog.subcategoryId],
  );
  productId = rows[0]!.id;
});

afterAll(async () => {
  await purgeTestUsers();
});

const orderBody = () => ({
  governorateId: catalog.governorateId,
  fullAddress: 'بغداد، الكرادة',
  phone: '07733333333',
});

async function fillCart(token: string) {
  await api.post('/api/cart').set(bearer(token)).send({ productId, quantity: 1 }).expect(200);
}

async function placeOrder(token: string) {
  await fillCart(token);
  const res = await api.post('/api/orders').set(bearer(token)).send(orderBody()).expect(201);
  return res.body.data as { id: string; discount: number };
}

async function setStatus(orderId: string, status: string, note?: string) {
  await api
    .patch(`/api/admin/orders/${orderId}/status`)
    .set(bearer(adminToken))
    .send(note ? { status, note } : { status })
    .expect(200);
}

async function complete(orderId: string) {
  await setStatus(orderId, 'OUT_FOR_DELIVERY');
  await setStatus(orderId, 'COMPLETED');
}

/** زبونٌ استلم طلباً (شرط الأهلية). */
async function unlockedCustomer() {
  const user = await registerAndLogin();
  await complete((await placeOrder(user.token)).id);
  return user;
}

/** زبونٌ مؤهَّل عيدُه اليوم بتقويم المتجر. */
async function birthdayCustomer() {
  const user = await unlockedCustomer();
  const today = await storeToday();
  await api.post('/api/birthday').set(bearer(user.token)).send({ day: today.day, month: today.month }).expect(200);
  return user;
}

async function usageOf(userId: string) {
  const { rows } = await db.query<{ order_id: string; amount: string }>(
    'SELECT order_id::text, amount::text FROM birthday_discount_usage WHERE user_id = $1',
    [userId],
  );
  return rows;
}

async function quoteBirthday(token: string) {
  const res = await api
    .get('/api/orders/checkout-quote')
    .query({ governorateId: catalog.governorateId })
    .set(bearer(token))
    .expect(200);
  return res.body.data.birthdayDiscount as number;
}

describe('approved values', () => {
  it('5% of the products total, notified from 09:00 in Asia/Baghdad', () => {
    expect(BIRTHDAY_DISCOUNT_PERCENT).toBe(5);
    expect(config.storeTimezone).toBe('Asia/Baghdad');
    expect(config.birthdayRewards.notifyFromHour).toBe(9);
  });
});

describe('February 29 birthdays celebrate on February 28 in non-leap years', () => {
  /** ظهر يومٍ بتوقيت بغداد (UTC+3 بلا توقيتٍ صيفي). */
  const baghdad = (isoDate: string, hhmm = '12:00') => new Date(`${isoDate}T${hhmm}:00+03:00`);

  async function leapling() {
    const user = await unlockedCustomer();
    await db.query('UPDATE users SET birth_day = 29, birth_month = 2, birthday_set_at = now() WHERE id = $1', [
      user.userId,
    ]);
    return user;
  }

  it('status: Feb 28 of a non-leap year is the day (valid until Baghdad midnight); Mar 1 and Feb 28 of a leap year are not', async () => {
    const c = await leapling();
    const tz = config.storeTimezone;

    const feb28 = await birthdayRepo.status(db, c.userId, tz, baghdad('2027-02-28'));
    expect(feb28).toMatchObject({ isBirthdayToday: true, rewardAvailable: true, day: 29, month: 2 });
    expect(feb28.validUntil).toBe(new Date('2027-02-28T21:00:00.000Z').toISOString());

    for (const notTheDay of ['2027-02-27', '2027-03-01', '2028-02-28', '2028-03-01']) {
      const s = await birthdayRepo.status(db, c.userId, tz, baghdad(notTheDay));
      expect(s, notTheDay).toMatchObject({ isBirthdayToday: false, rewardAvailable: false, validUntil: null });
    }
    const feb29 = await birthdayRepo.status(db, c.userId, tz, baghdad('2028-02-29'));
    expect(feb29).toMatchObject({ isBirthdayToday: true, rewardAvailable: true });
  });

  it('Baghdad calendar decides, not UTC: 23:30 Feb 27 UTC is already Feb 28 in Baghdad', async () => {
    const c = await leapling();
    const s = await birthdayRepo.status(db, c.userId, config.storeTimezone, new Date('2027-02-27T23:30:00Z'));
    expect(s.isBirthdayToday).toBe(true);
  });

  it('the 09:00 job grants on Feb 28 of a non-leap year — not at 08:59, not on Mar 1 — and only once', async () => {
    const c = await leapling();
    const grants = async () =>
      (
        await db.query<{ birthday_on: string; reward_year: number }>(
          `SELECT to_char(birthday_on, 'YYYY-MM-DD') AS birthday_on, reward_year
             FROM birthday_rewards WHERE user_id = $1`,
          [c.userId],
        )
      ).rows;
    const run = (at: Date) => grantDueBirthdayRewards({ at, notifyFromHour: 9, batchSize: 100_000 });

    await run(baghdad('2027-02-28', '08:59'));
    expect(await grants()).toHaveLength(0);
    await run(baghdad('2027-03-01', '10:00'));
    expect(await grants()).toHaveLength(0);

    await run(baghdad('2027-02-28', '09:00'));
    await run(baghdad('2027-02-28', '15:00'));
    expect(await grants()).toEqual([{ birthday_on: '2027-02-28', reward_year: 2027 }]);
  });
});

describe('a rejected order that used the reward forfeits it permanently', () => {
  it('rejected while pending: the reward stays used — status, quote, the next order and the job all say so', async () => {
    const c = await birthdayCustomer();
    expect(await quoteBirthday(c.token)).toBe(0); // العربة فارغة بعد الطلب الأول
    const order = await placeOrder(c.token);
    expect(order.discount).toBeGreaterThan(0);

    await setStatus(order.id, 'REJECTED', 'رفض اختباري');

    const status = (await api.get('/api/birthday').set(bearer(c.token)).expect(200)).body.data;
    expect(status).toMatchObject({ isBirthdayToday: true, rewardAvailable: false });
    expect(status.usedThisYear).toMatchObject({ orderId: order.id, amount: order.discount });

    await fillCart(c.token);
    expect(await quoteBirthday(c.token)).toBe(0);
    const next = await api.post('/api/orders').set(bearer(c.token)).send(orderBody()).expect(201);
    expect(next.body.data.discount).toBe(0);

    expect(await usageOf(c.userId)).toEqual([{ order_id: order.id, amount: String(order.discount.toFixed(2)) }]);

    await grantDueBirthdayRewards({ notifyFromHour: 0, batchSize: 100_000 });
    const { rows } = await db.query('SELECT 1 FROM birthday_rewards WHERE user_id = $1', [c.userId]);
    expect(rows).toHaveLength(0);
  });

  it('rejected after approval (stock restored) still does not restore the reward', async () => {
    const c = await birthdayCustomer();
    const order = await placeOrder(c.token);
    expect(order.discount).toBeGreaterThan(0);
    await setStatus(order.id, 'OUT_FOR_DELIVERY');
    await setStatus(order.id, 'REJECTED', 'رفض بعد القبول');

    const status = (await api.get('/api/birthday').set(bearer(c.token)).expect(200)).body.data;
    expect(status.rewardAvailable).toBe(false);
    expect(status.usedThisYear.orderId).toBe(order.id);
    expect(await usageOf(c.userId)).toHaveLength(1);
    expect((await placeOrder(c.token)).discount).toBe(0);
  });

  it('the customer cannot touch it: re-setting the birthday is refused and no customer route writes the reward', async () => {
    const c = await birthdayCustomer();
    const order = await placeOrder(c.token);
    await setStatus(order.id, 'REJECTED', 'رفض');
    const today = await storeToday();
    const again = await api.post('/api/birthday').set(bearer(c.token)).send({ day: today.day, month: today.month });
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.status).toBeLessThan(500);
    expect((await api.get('/api/birthday').set(bearer(c.token)).expect(200)).body.data.rewardAvailable).toBe(false);
    expect(await usageOf(c.userId)).toHaveLength(1);
  });

  it('no server code deletes or rewrites a redemption, or deletes an order (which would cascade it away)', () => {
    const src = path.resolve(__dirname, '../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) {
          if (name !== 'migrations') walk(full);
          continue;
        }
        if (!/\.(ts|sql)$/.test(name)) continue;
        const text = readFileSync(full, 'utf8');
        if (/(DELETE\s+FROM|UPDATE)\s+birthday_discount_usage/i.test(text)) offenders.push(`${full}: usage`);
        if (/DELETE\s+FROM\s+orders\b/i.test(text)) offenders.push(`${full}: orders`);
      }
    };
    walk(src);
    expect(offenders).toEqual([]);
  });
});

describe('concurrent and duplicate checkout redeem the reward at most once', () => {
  it('parallel checkouts of the same cart: one order, one redemption, the rest refused cleanly', async () => {
    const c = await birthdayCustomer();
    await fillCart(c.token);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => api.post('/api/orders').set(bearer(c.token)).send(orderBody())),
    );
    const created = results.filter((r) => r.status === 201);
    expect(created).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) {
      expect(r.status, JSON.stringify(r.body)).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    expect(created[0]!.body.data.discount).toBeGreaterThan(0);
    expect(await usageOf(c.userId)).toEqual([
      { order_id: created[0]!.body.data.id, amount: expect.any(String) },
    ]);
  });

  it('two carts racing (two devices, refilled between): the second order gets no birthday discount', async () => {
    const c = await birthdayCustomer();
    await fillCart(c.token);
    const [a] = await Promise.all([
      api.post('/api/orders').set(bearer(c.token)).send(orderBody()),
      fillCart(c.token).catch(() => undefined),
    ]);
    expect(a.status).toBe(201);
    await fillCart(c.token).catch(() => undefined);
    const b = await api.post('/api/orders').set(bearer(c.token)).send(orderBody());
    expect(b.status).toBe(201);
    const discounts = [a.body.data.discount, b.body.data.discount];
    expect(discounts.filter((d: number) => d > 0)).toHaveLength(1);
    expect(await usageOf(c.userId)).toHaveLength(1);
  });

  it('a retried submit with the same Idempotency-Key replays the same order — never a second redemption', async () => {
    const c = await birthdayCustomer();
    await fillCart(c.token);
    const key = `s98-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const first = await api.post('/api/orders').set(bearer(c.token)).set('Idempotency-Key', key).send(orderBody());
    const replay = await api.post('/api/orders').set(bearer(c.token)).set('Idempotency-Key', key).send(orderBody());
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect(await usageOf(c.userId)).toHaveLength(1);
  });

  it('the database is the guard: concurrent consume() for the same customer and year — exactly one wins', async () => {
    const c = await birthdayCustomer();
    const o1 = await placeOrder(c.token); // يستهلك المكافأة عبر المسار الحقيقي
    await db.query('DELETE FROM birthday_discount_usage WHERE user_id = $1', [c.userId]); // تهيئة الاختبار وحده
    const o2 = await placeOrder(c.token);
    await db.query('DELETE FROM birthday_discount_usage WHERE user_id = $1', [c.userId]);

    const outcomes = await Promise.all(
      [o1.id, o2.id, o1.id, o2.id].map((orderId) =>
        withTransaction((tx) => birthdayRepo.consume(tx, c.userId, orderId, 1000, config.storeTimezone)),
      ),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect(await usageOf(c.userId)).toHaveLength(1);
  });
});

describe('admin-written notifications are Arabic-only', () => {
  it('a Kurdish-interface customer receives the Arabic text exactly as written — in the list and in the push', async () => {
    const c = await registerAndLogin();
    await db.query(`UPDATE users SET preferred_language = 'ckb' WHERE id = $1`, [c.userId]);
    const device = `test-device-s98-${Date.now()}`.padEnd(40, 'k');
    await api.post('/api/devices').set(bearer(c.token)).send({ token: device, platform: 'android' }).expect(200);
    // رسالة المسؤول من نوع «عروض» فتحكمها موافقة العروض (مطفأة افتراضياً) — نشغّلها.
    await api.patch('/api/notifications/prefs').set(bearer(c.token)).send({ key: 'offers', enabled: true }).expect(200);
    const title = 'تنبيه من المتجر';
    const body = 'وصلت دفعة جديدة من المجسّمات اليوم.';
    await api
      .post('/api/admin/notifications')
      .set(bearer(adminToken))
      .send({ userId: c.userId, title, body })
      .expect(201);

    const list = await api
      .get('/api/notifications')
      .set(bearer(c.token))
      .set(SCHEMA_2)
      .set('Accept-Language', 'ckb')
      .expect(200);
    const items = (list.body.data.items ?? list.body.data) as Array<{ title: string; body: string }>;
    expect(items.find((n) => n.title === title)).toMatchObject({ title, body });

    const calls: PushMessage[] = [];
    const provider: PushProvider = {
      name: 'recording',
      async send(message) {
        calls.push(message);
        return { sent: message.tokens.length, invalidTokens: [], acceptedTokens: message.tokens, transientTokens: [] };
      },
    };
    await dispatchPushOutbox({ provider, batchSize: 100_000 });
    const pushed = calls.find((m) => m.tokens.includes(device));
    expect(pushed).toMatchObject({ title, body });
  });

  it('no Kurdish field is required: Arabic title + body alone are accepted', async () => {
    const c = await registerAndLogin();
    await db.query(`UPDATE users SET preferred_language = 'ckb' WHERE id = $1`, [c.userId]);
    await api
      .post('/api/admin/notifications')
      .set(bearer(adminToken))
      .send({ userId: c.userId, title: 'عنوان', body: 'نص' })
      .expect(201);
  });
});
