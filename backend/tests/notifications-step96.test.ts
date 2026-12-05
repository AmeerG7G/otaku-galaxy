import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { BIRTHDAY_DISCOUNT_PERCENT } from '../src/domain/birthday.js';
import {
  LEGACY_NOTIFICATION_TYPES,
  visibleNotificationTypes,
} from '../src/domain/notificationSchema.js';
import { grantDueBirthdayRewards } from '../src/jobs/birthdayRewardJob.js';
import { dispatchPushOutbox, PREF_FOR_TYPE } from '../src/jobs/pushOutboxJob.js';
import type { PushMessage, PushProvider } from '../src/services/push/index.js';
import { NOTIFICATION_TYPES } from '../src/types/index.js';
import {
  api,
  createAdminUser,
  purgeTestUsers,
  registerAndLogin,
  seedTestCatalog,
  storeToday,
} from './helpers.js';

/**
 * STEP 96 — إشعار عيد الميلاد ومكافأته، وحماية التطبيقات القديمة من الأنواع الجديدة.
 *
 * الخصم نفسه (٥٪، يوم الميلاد، مرةً في السنة) قائمٌ ومحروسٌ في
 * `birthday-fixed-discount.test.ts`؛ هنا: المنح، والإشعار، وعدم التكرار،
 * والتفضيل، والسجلّ في اللوحة، والتوافق مع النسخ القديمة.
 */

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const SCHEMA_2 = { 'X-Notification-Schema': '2' };
const NOW = { notifyFromHour: 0 }; // الاختبار لا يعتمد على ساعة تشغيله

let adminToken: string;
let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
let productId: string;

beforeAll(async () => {
  catalog = await seedTestCatalog();
  adminToken = await createAdminUser();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (name, description, price, category_id, subcategory_id, stock)
     VALUES ('ميلاد ٩٦ ' || gen_random_uuid(), 'وصف', 20000, $1, $2, 500) RETURNING id`,
    [catalog.categoryId, catalog.subcategoryId],
  );
  productId = rows[0]!.id;
});

afterAll(async () => {
  await purgeTestUsers();
});

async function placeOrder(token: string) {
  await api.post('/api/cart').set(bearer(token)).send({ productId, quantity: 1 }).expect(200);
  const res = await api
    .post('/api/orders')
    .set(bearer(token))
    .send({ governorateId: catalog.governorateId, fullAddress: 'بغداد، الكرادة', phone: '07733333333' })
    .expect(201);
  return res.body.data as { id: string; discount: number };
}

async function complete(orderId: string) {
  for (const status of ['OUT_FOR_DELIVERY', 'COMPLETED']) {
    await api.patch(`/api/admin/orders/${orderId}/status`).set(bearer(adminToken)).send({ status }).expect(200);
  }
}

/** زبون استلم طلباً وسجّل ميلاده اليوم (بتقويم المتجر). */
async function birthdayCustomer() {
  const user = await registerAndLogin();
  const first = await placeOrder(user.token);
  await complete(first.id);
  const today = await storeToday();
  await api.post('/api/birthday').set(bearer(user.token)).send({ day: today.day, month: today.month }).expect(200);
  return user;
}

async function grantsOf(userId: string) {
  const { rows } = await db.query<{ id: string; notification_id: string | null; discount_percent: number }>(
    'SELECT id, notification_id, discount_percent FROM birthday_rewards WHERE user_id = $1',
    [userId],
  );
  return rows;
}

async function birthdayNotificationsOf(userId: string) {
  const { rows } = await db.query<{ id: string; title: string; body: string }>(
    `SELECT id, title, body FROM notifications WHERE user_id = $1 AND type = 'birthday'`,
    [userId],
  );
  return rows;
}

describe('old app versions never receive a type they cannot read', () => {
  it('the legacy set is exactly what app ≤ 1.0.1 parses; schema 2 = every type', () => {
    expect([...LEGACY_NOTIFICATION_TYPES]).toEqual([
      'orderAccepted', 'orderRejected', 'deliveryUpdate', 'receiptReminder',
      'reviewApproved', 'reviewRejected', 'backInStock', 'promotion', 'rewardClaimed',
    ]);
    expect(visibleNotificationTypes(undefined)).toEqual(LEGACY_NOTIFICATION_TYPES);
    expect(visibleNotificationTypes('1')).toEqual(LEGACY_NOTIFICATION_TYPES);
    expect(visibleNotificationTypes('nonsense')).toEqual(LEGACY_NOTIFICATION_TYPES);
    expect(visibleNotificationTypes('2')).toEqual(NOTIFICATION_TYPES);
  });

  it('without the header (the released app) new types are hidden from the list and the badge', async () => {
    const c = await registerAndLogin();
    for (const type of ['orderAccepted', 'restockScheduled', 'birthday']) {
      await db.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1, $2, $3, '')`, [c.userId, type, type]);
    }
    const legacy = await api.get('/api/notifications').set(bearer(c.token)).expect(200);
    expect(legacy.body.data.items.map((n: { type: string }) => n.type)).toEqual(['orderAccepted']);
    expect(legacy.body.data.unread).toBe(1);

    const current = await api.get('/api/notifications').set(bearer(c.token)).set(SCHEMA_2).expect(200);
    expect(current.body.data.items.map((n: { type: string }) => n.type).sort()).toEqual(
      ['birthday', 'orderAccepted', 'restockScheduled'],
    );
    expect(current.body.data.unread).toBe(3);

    // تعليم إشعارٍ مقروءاً يعيد عدّاد ما يراه العميل نفسه.
    const [first] = current.body.data.items;
    const marked = await api.post(`/api/notifications/${first.id}/read`).set(bearer(c.token)).set(SCHEMA_2).expect(200);
    expect(marked.body.data.unread).toBe(2);
  });
});

describe('birthday reward: granted and notified once, by the same rule as the discount', () => {
  it('an eligible customer gets one grant and one Arabic notification; re-runs and parallel workers add nothing', async () => {
    const c = await birthdayCustomer();
    await grantDueBirthdayRewards(NOW);
    await Promise.all([grantDueBirthdayRewards(NOW), grantDueBirthdayRewards(NOW), grantDueBirthdayRewards(NOW)]);

    const grants = await grantsOf(c.userId);
    expect(grants).toHaveLength(1);
    expect(grants[0]!.discount_percent).toBe(BIRTHDAY_DISCOUNT_PERCENT);
    const notes = await birthdayNotificationsOf(c.userId);
    expect(notes).toHaveLength(1);
    expect(grants[0]!.notification_id).toBe(notes[0]!.id);
    expect(notes[0]).toMatchObject({
      title: 'اليوم عيد ميلادك! 🎉',
      body: 'مجرة الأوتاكو تهديك خصماً خاصاً بمناسبة عيد ميلادك. افتح التطبيق واكتشف هديتك!',
    });
  });

  it('a Kurdish customer is notified in Kurdish', async () => {
    const c = await birthdayCustomer();
    await db.query(`UPDATE users SET preferred_language = 'ckb' WHERE id = $1`, [c.userId]);
    await grantDueBirthdayRewards(NOW);
    const [note] = await birthdayNotificationsOf(c.userId);
    expect(note!.title).toBe('ئەمڕۆ ڕۆژی لەدایکبوونتە! 🎉');
  });

  it('no notification before the configured hour (the discount itself is valid all day)', async () => {
    const c = await birthdayCustomer();
    await grantDueBirthdayRewards({ notifyFromHour: 24 });
    expect(await grantsOf(c.userId)).toHaveLength(0);
    const status = await api.get('/api/birthday').set(bearer(c.token)).expect(200);
    expect(status.body.data.rewardAvailable).toBe(true);
  });

  it('not eligible ⇒ nothing: no completed order, another day, discount already used, suspended', async () => {
    const today = await storeToday();
    const noOrder = await registerAndLogin();
    await db.query('UPDATE users SET birth_day = $2, birth_month = $3 WHERE id = $1', [noOrder.userId, today.day, today.month]);

    const otherDay = await registerAndLogin();
    await complete((await placeOrder(otherDay.token)).id);
    const other = today.day === 1 ? 2 : 1;
    await api.post('/api/birthday').set(bearer(otherDay.token)).send({ day: other, month: today.month }).expect(200);

    const used = await birthdayCustomer();
    const withDiscount = await placeOrder(used.token); // الخصم يُستهلك عند إنشاء الطلب
    expect(withDiscount.discount).toBeGreaterThan(0);

    const suspended = await birthdayCustomer();
    await db.query('UPDATE users SET is_active = FALSE WHERE id = $1', [suspended.userId]);

    await grantDueBirthdayRewards(NOW);
    for (const c of [noOrder, otherDay, used, suspended]) {
      expect(await grantsOf(c.userId)).toHaveLength(0);
      expect(await birthdayNotificationsOf(c.userId)).toHaveLength(0);
    }
  });

  it('the birthday preference governs the push only — the in-app row is always written', async () => {
    expect(PREF_FOR_TYPE.birthday).toBe('birthday');
    const c = await birthdayCustomer();
    const device = `test-device-s96-${Date.now()}`.padEnd(40, 'x');
    await api.post('/api/devices').set(bearer(c.token)).send({ token: device, platform: 'android' }).expect(200);
    await api.patch('/api/notifications/prefs').set(bearer(c.token)).send({ key: 'birthday', enabled: false }).expect(200);
    await grantDueBirthdayRewards(NOW);

    const calls: PushMessage[] = [];
    const provider: PushProvider = {
      name: 'recording',
      async send(message) {
        calls.push(message);
        return { sent: message.tokens.length, invalidTokens: [] };
      },
    };
    await dispatchPushOutbox({ provider, batchSize: 100_000 });
    expect(await birthdayNotificationsOf(c.userId)).toHaveLength(1);
    const [note] = await birthdayNotificationsOf(c.userId);
    expect(calls.some((m) => m.tokens.includes(device) && m.data?.notificationId === note!.id)).toBe(false);
    const { rows } = await db.query(
      `SELECT o.status, o.last_error FROM push_outbox o
         JOIN notifications n ON n.id = o.notification_id
        WHERE n.user_id = $1 AND n.type = 'birthday'`,
      [c.userId],
    );
    expect(rows[0]).toMatchObject({ status: 'skipped', last_error: 'pref_disabled' });
  });
});

describe('birthday status for the reward screen', () => {
  it('on the day: valid until the end of the store day; after use: the order that used it', async () => {
    const c = await birthdayCustomer();
    const before = (await api.get('/api/birthday').set(bearer(c.token)).expect(200)).body.data;
    expect(before).toMatchObject({ isBirthdayToday: true, rewardAvailable: true, usedThisYear: null });
    expect(new Date(before.validUntil).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(before.validUntil).getTime() - Date.now()).toBeLessThanOrEqual(24 * 3600 * 1000);

    const order = await placeOrder(c.token);
    const after = (await api.get('/api/birthday').set(bearer(c.token)).expect(200)).body.data;
    expect(after.rewardAvailable).toBe(false);
    expect(after.usedThisYear).toMatchObject({ orderId: order.id, amount: order.discount });
  });

  it('not the day: no validity window', async () => {
    const c = await registerAndLogin();
    const res = await api.get('/api/birthday').set(bearer(c.token)).expect(200);
    expect(res.body.data).toMatchObject({ validUntil: null, usedThisYear: null });
  });
});

describe('dashboard: birthday reward history', () => {
  it('lists grant, notification push state and redemption; status is derived (available → redeemed, past day → expired)', async () => {
    const c = await birthdayCustomer();
    await grantDueBirthdayRewards(NOW);
    const find = async (status?: string) => {
      const res = await api
        .get('/api/admin/birthday-rewards')
        .query({ limit: 100, ...(status ? { status } : {}) })
        .set(bearer(adminToken))
        .expect(200);
      return res.body.data;
    };
    const available = (await find('available')).items.find((r: { userId: string }) => r.userId === c.userId);
    expect(available).toMatchObject({ status: 'available', discountPercent: BIRTHDAY_DISCOUNT_PERCENT, redemption: null });
    expect(available.notification).toMatchObject({ read: false });

    const order = await placeOrder(c.token);
    const redeemed = (await find('redeemed')).items.find((r: { userId: string }) => r.userId === c.userId);
    expect(redeemed.redemption).toMatchObject({ orderId: order.id, amount: order.discount });

    const lapsed = await registerAndLogin();
    await db.query(
      `INSERT INTO birthday_rewards (user_id, reward_year, birthday_on, discount_percent)
       VALUES ($1, EXTRACT(YEAR FROM current_date - 400)::int, current_date - 400, 5)`,
      [lapsed.userId],
    );
    const all = await find();
    const expired = all.items.find((r: { userId: string }) => r.userId === lapsed.userId);
    expect(expired).toMatchObject({ status: 'expired', notification: null, redemption: null });
    expect(all.summary.expired).toBeGreaterThanOrEqual(1);
  });

  it('a single-customer message says whether a push can reach them, and never bypasses offers', async () => {
    const c = await registerAndLogin();
    await api
      .post('/api/devices')
      .set(bearer(c.token))
      .send({ token: `test-device-s96m-${Date.now()}`.padEnd(40, 'x'), platform: 'android' })
      .expect(200);
    const res = await api
      .post('/api/admin/notifications')
      .set(bearer(adminToken))
      .send({ userId: c.userId, title: 'رسالة', body: 'نص' })
      .expect(201);
    expect(res.body.data.push).toMatchObject({ eligible: false });
    expect(['pref_disabled', 'push_not_configured']).toContain(res.body.data.push.reason);
    expect(res.body.data).not.toHaveProperty('delivered');
  });
});
