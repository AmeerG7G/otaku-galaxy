import { afterAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { dispatchPushOutbox, PREF_FOR_TYPE } from '../src/jobs/pushOutboxJob.js';
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_PREF_KEYS } from '../src/repositories/notificationPrefsRepo.js';
import type { PushMessage, PushProvider } from '../src/services/push/index.js';
import { NOTIFICATION_TYPES } from '../src/types/index.js';
import { api, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * أيّ تفضيلٍ يكتم أيّ دفع — قرار المالك 2026-12-04.
 *
 * إطفاء «العروض» (`offers`) يكتم `promotion` وحده، ولا يمسّ تحديثات الطلب ولا
 * التوفّر ولا غيرها: لكلّ نوعٍ معاملاتيٍّ مفتاحه. التفضيل يحكم الدفع فقط.
 */

const EXPECTED = {
  orderAccepted: 'orders',
  orderRejected: 'orders',
  deliveryUpdate: 'orders',
  receiptReminder: 'orders',
  reviewApproved: 'reviews',
  reviewRejected: 'reviews',
  backInStock: 'stock',
  restockScheduled: 'stock',
  promotion: 'offers',
  rewardClaimed: 'points',
  // STEP 96: يوم الميلاد يتبع تفضيله — كان التفضيل بلا نوعٍ يحكمه قبلها.
  birthday: 'birthday',
} as const;

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('notification type → preference mapping (pure)', () => {
  it('maps every notification type explicitly, exactly as documented', () => {
    expect(Object.keys(PREF_FOR_TYPE).sort()).toEqual([...NOTIFICATION_TYPES].sort());
    expect(PREF_FOR_TYPE).toEqual(EXPECTED);
    for (const key of Object.values(PREF_FOR_TYPE)) {
      expect(NOTIFICATION_PREF_KEYS).toContain(key);
    }
  });

  it('offers governs promotion ONLY', () => {
    const offersTypes = Object.entries(PREF_FOR_TYPE)
      .filter(([, key]) => key === 'offers')
      .map(([type]) => type);
    expect(offersTypes).toEqual(['promotion']);
  });

  it('offers is the only preference off by default', () => {
    const off = Object.entries(DEFAULT_NOTIFICATION_PREFS)
      .filter(([, on]) => !on)
      .map(([key]) => key);
    expect(off).toEqual(['offers']);
  });
});

describe('notification type → preference mapping (dispatch, real DB)', () => {
  afterAll(async () => {
    await purgeTestUsers();
  });

  it('offers OFF: promotion is skipped, every other type is still pushed', async () => {
    const customer = await registerAndLogin();
    const device = `test-device-prefmap-${Date.now()}`.padEnd(40, 'x');
    await api.post('/api/devices').set(bearer(customer.token)).send({ token: device, platform: 'android' }).expect(200);
    // صريحاً لا افتراضياً: الحكم يبقى صحيحاً لو تغيّر الافتراضي يوماً.
    await api.patch('/api/notifications/prefs').set(bearer(customer.token)).send({ key: 'offers', enabled: false }).expect(200);

    for (const type of NOTIFICATION_TYPES) {
      await db.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1, $2, $3, 'نص')`, [
        customer.userId,
        type,
        `prefmap-${type}`,
      ]);
    }

    const calls: PushMessage[] = [];
    const provider: PushProvider = {
      name: 'recording',
      async send(message) {
        calls.push(message);
        return { sent: message.tokens.length, invalidTokens: [], transientFailures: 0 };
      },
    };
    await dispatchPushOutbox({ provider, batchSize: 100_000 });

    const { rows } = await db.query<{ type: string; status: string; last_error: string | null }>(
      `SELECT data->>'type' AS type, status, last_error
         FROM push_outbox WHERE user_id = $1 AND audience = 'customer'`,
      [customer.userId],
    );
    const outcome = Object.fromEntries(rows.map((r) => [r.type, [r.status, r.last_error]]));
    for (const type of NOTIFICATION_TYPES) {
      expect(outcome[type], type).toEqual(type === 'promotion' ? ['skipped', 'pref_disabled'] : ['sent', null]);
    }
    const pushedTitles = calls.filter((m) => m.tokens.includes(device)).map((m) => m.title).sort();
    expect(pushedTitles).toEqual(
      NOTIFICATION_TYPES.filter((t) => t !== 'promotion').map((t) => `prefmap-${t}`).sort(),
    );
  });

  it('each transactional preference silences its own types and nothing else', async () => {
    for (const key of NOTIFICATION_PREF_KEYS.filter((k) => k !== 'offers' && k !== 'birthday')) {
      const customer = await registerAndLogin();
      const device = `test-device-prefmap-${key}-${Date.now()}`.padEnd(40, 'x');
      await api.post('/api/devices').set(bearer(customer.token)).send({ token: device, platform: 'android' }).expect(200);
      await api.patch('/api/notifications/prefs').set(bearer(customer.token)).send({ key: 'offers', enabled: true }).expect(200);
      await api.patch('/api/notifications/prefs').set(bearer(customer.token)).send({ key, enabled: false }).expect(200);
      for (const type of NOTIFICATION_TYPES) {
        await db.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1, $2, $3, 'نص')`, [
          customer.userId,
          type,
          `prefmap-${type}`,
        ]);
      }
      const provider: PushProvider = {
        name: 'recording',
        async send(message) {
          return { sent: message.tokens.length, invalidTokens: [], transientFailures: 0 };
        },
      };
      await dispatchPushOutbox({ provider, batchSize: 100_000 });
      const { rows } = await db.query<{ type: string; status: string }>(
        `SELECT data->>'type' AS type, status FROM push_outbox WHERE user_id = $1 AND audience = 'customer'`,
        [customer.userId],
      );
      for (const row of rows) {
        const silenced = PREF_FOR_TYPE[row.type as keyof typeof PREF_FOR_TYPE] === key;
        expect(row.status, `${key} off → ${row.type}`).toBe(silenced ? 'skipped' : 'sent');
      }
      expect(rows).toHaveLength(NOTIFICATION_TYPES.length);
    }
  });
});
