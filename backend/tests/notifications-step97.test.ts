import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { dispatchPushOutbox } from '../src/jobs/pushOutboxJob.js';
import type { PushProvider } from '../src/services/push/index.js';
import { MAX_ACTIVE_DEVICES_PER_CUSTOMER } from '../src/services/pushService.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * STEP 97 — حالة الإشعارات الفورية لزبونٍ في اللوحة: أجهزته (بلا رموزها)،
 * تفضيلاته (قراءةً لا تعديلاً)، وآخر دفعاته بحالتها الصادقة.
 */

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
let seq = 0;
const deviceToken = (label: string) => `test-device-${label}-${Date.now()}-${seq++}`.padEnd(48, 'z');

let adminToken: string;

beforeAll(async () => {
  adminToken = await createAdminUser();
});

afterAll(async () => {
  await purgeTestUsers();
});

describe('dashboard: one customer’s push devices, preferences and recent pushes', () => {
  it('reachable vs. unreachable devices with the reason, prefs as stored, recent pushes — and never a token', async () => {
    const c = await registerAndLogin();
    const live = deviceToken('live');
    const ended = deviceToken('ended');
    const off = deviceToken('off');
    for (const t of [live, ended, off]) {
      await api.post('/api/devices').set(bearer(c.token)).send({ token: t, platform: 'android' }).expect(200);
    }
    // جهازٌ جلسته انتهت، وجهازٌ عُطّل (رمز ميت أو خروج).
    const otherSession = await db.query<{ id: string }>(
      `INSERT INTO auth_sessions (id, user_id, expires_at, revoked_at, revoked_reason)
       VALUES (gen_random_uuid(), $1, now() + interval '1 day', now(), 'logout') RETURNING id::text`,
      [c.userId],
    );
    await db.query('UPDATE device_tokens SET session_id = $2 WHERE token = $1', [ended, otherSession.rows[0]!.id]);
    await db.query('UPDATE device_tokens SET is_active = FALSE WHERE token = $1', [off]);
    await api.patch('/api/notifications/prefs').set(bearer(c.token)).send({ key: 'offers', enabled: true }).expect(200);
    await api.patch('/api/notifications/prefs').set(bearer(c.token)).send({ key: 'reviews', enabled: false }).expect(200);

    await api
      .post('/api/admin/notifications')
      .set(bearer(adminToken))
      .send({ userId: c.userId, title: 'رسالة دعم', body: 'نص' })
      .expect(201);
    const provider: PushProvider = {
      name: 'recording',
      send: async ({ tokens }) => ({ sent: tokens.length, invalidTokens: [], acceptedTokens: tokens, transientTokens: [] }),
    };
    await dispatchPushOutbox({ provider, batchSize: 100_000 });

    const res = await api.get(`/api/admin/customers/${c.userId}/push`).set(bearer(adminToken)).expect(200);
    const data = res.body.data;
    expect(data.prefs).toMatchObject({ offers: true, reviews: false, orders: true });
    expect(data.reachableDevices).toBe(1);
    expect(data.devices).toHaveLength(3);
    expect(data.devices[0]).toMatchObject({ platform: 'android', reachable: true, reason: null });
    expect(data.devices.map((d: { reason: string | null }) => d.reason).sort()).toEqual(
      [null, 'inactive', 'session_ended'].sort(),
    );
    expect(data.recent[0]).toMatchObject({
      type: 'promotion',
      title: 'رسالة دعم',
      status: 'sent',
      devicesAccepted: 1,
    });
    expect(data.push).toHaveProperty('configured');

    const body = JSON.stringify(res.body);
    for (const t of [live, ended, off]) {
      expect(body).not.toContain(t);
      expect(body).not.toContain(t.slice(0, 24));
    }
  });

  it('reading it changes nothing: prefs and devices are the same after the call', async () => {
    const c = await registerAndLogin();
    await api.post('/api/devices').set(bearer(c.token)).send({ token: deviceToken('r'), platform: 'android' }).expect(200);
    const before = await api.get('/api/notifications/prefs').set(bearer(c.token)).expect(200);
    await api.get(`/api/admin/customers/${c.userId}/push`).set(bearer(adminToken)).expect(200);
    const after = await api.get('/api/notifications/prefs').set(bearer(c.token)).expect(200);
    expect(after.body.data).toEqual(before.body.data);
  });

  it('an admin or unknown id is not a customer ⇒ 404; a customer token ⇒ 403', async () => {
    const admin = await db.query<{ id: string }>(`SELECT id::text FROM users WHERE role = 'admin' LIMIT 1`);
    await api.get(`/api/admin/customers/${admin.rows[0]!.id}/push`).set(bearer(adminToken)).expect(404);
    await api.get('/api/admin/customers/00000000-0000-4000-8000-000000000000/push').set(bearer(adminToken)).expect(404);
    const c = await registerAndLogin();
    await api.get(`/api/admin/customers/${c.userId}/push`).set(bearer(c.token)).expect(403);
  });
});

describe('abuse limit: active devices per customer', () => {
  it('registering more than the cap deactivates the least recently seen (never deletes); re-opening the app re-activates it', async () => {
    const c = await registerAndLogin();
    const tokens: string[] = [];
    for (let i = 0; i <= MAX_ACTIVE_DEVICES_PER_CUSTOMER; i += 1) {
      const t = deviceToken(`cap${i}`);
      tokens.push(t);
      await api.post('/api/devices').set(bearer(c.token)).send({ token: t, platform: 'android' }).expect(200);
      // ترتيب «آخر ظهور» حتميّ.
      await db.query(`UPDATE device_tokens SET last_seen_at = now() - make_interval(secs => $2) WHERE token = $1`, [
        t,
        MAX_ACTIVE_DEVICES_PER_CUSTOMER + 1 - i,
      ]);
    }
    const state = async () =>
      (
        await db.query<{ token: string; is_active: boolean }>(
          'SELECT token, is_active FROM device_tokens WHERE user_id = $1',
          [c.userId],
        )
      ).rows;
    let rows = await state();
    expect(rows).toHaveLength(MAX_ACTIVE_DEVICES_PER_CUSTOMER + 1);
    expect(rows.filter((r) => r.is_active)).toHaveLength(MAX_ACTIVE_DEVICES_PER_CUSTOMER);
    expect(rows.find((r) => r.token === tokens[0])!.is_active).toBe(false);

    // الهاتف الأقدم يفتح التطبيق فيسجّل رمزه ثانيةً ⇒ يعود، ويُعطَّل التالي في القِدم.
    await api.post('/api/devices').set(bearer(c.token)).send({ token: tokens[0], platform: 'android' }).expect(200);
    rows = await state();
    expect(rows.find((r) => r.token === tokens[0])!.is_active).toBe(true);
    expect(rows.filter((r) => r.is_active)).toHaveLength(MAX_ACTIVE_DEVICES_PER_CUSTOMER);
    expect(rows.find((r) => r.token === tokens[1])!.is_active).toBe(false);
  });
});

