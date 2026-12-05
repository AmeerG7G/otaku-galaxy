import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '../src/database/pool.js';
import { dispatchPushOutbox } from '../src/jobs/pushOutboxJob.js';
import { authSessionRepo } from '../src/repositories/authSessionRepo.js';
import type { PushMessage, PushProvider, PushResult } from '../src/services/push/index.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * STEP 95 — إصلاح منظومة الإشعارات كاملة (الخادم).
 *
 *  • صفحات قائمة الزبون: الشكل القديم بلا معاملات، ومؤشّرٌ ثابت بعده.
 *  • رفضُ FCM لإعدادٍ خاطئ (مشروع آخر) لا يعطّل أجهزة الزبائن.
 *  • جهازٌ مربوطٌ بجلسةٍ أُبطلت أو انتهت لا يُرسَل إليه.
 *  • معاينة البثّ وردّه يقولان كم يبلغه الدفع فعلاً — لا «وصل».
 */

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
let seq = 0;
const deviceToken = (label: string) => `test-device-s95-${label}-${Date.now()}-${seq++}`.padEnd(40, 'x');

async function registerDevice(token: string, device: string) {
  await api.post('/api/devices').set(bearer(token)).send({ token: device, platform: 'android' }).expect(200);
}

async function insertNotifications(userId: string, count: number, at?: string) {
  for (let i = 0; i < count; i += 1) {
    await db.query(
      `INSERT INTO notifications (user_id, type, title, body, created_at)
       VALUES ($1, 'orderAccepted', $2, '', COALESCE($3::timestamptz, now()))`,
      [userId, `n-${i}`, at ?? null],
    );
  }
}

function provider(behave: (message: PushMessage) => PushResult = ({ tokens }) => ({ sent: tokens.length, invalidTokens: [] })) {
  const calls: PushMessage[] = [];
  const p: PushProvider = {
    name: 'recording',
    async send(message) {
      calls.push(message);
      return behave(message);
    },
  };
  return { provider: p, calls };
}

async function outboxOf(userId: string) {
  const { rows } = await db.query<{ status: string; last_error: string | null }>(
    `SELECT status, last_error FROM push_outbox WHERE user_id = $1 AND audience = 'customer' ORDER BY push_outbox.id`,
    [userId],
  );
  return rows;
}

afterAll(async () => {
  await purgeTestUsers();
});

describe('GET /api/notifications — pages', () => {
  it('no parameters = the old shape (newest 100) plus unread and nextCursor', async () => {
    const c = await registerAndLogin();
    await insertNotifications(c.userId, 3);
    const res = await api.get('/api/notifications').set(bearer(c.token)).expect(200);
    expect(res.body.data.items).toHaveLength(3);
    expect(res.body.data.unread).toBe(3);
    expect(res.body.data.nextCursor).toBeNull();
  });

  it('walks every row exactly once with a stable cursor, even when rows share created_at', async () => {
    const c = await registerAndLogin();
    // نفس اللحظة لكل الصفوف: الترتيب يحسمه `id`، والمؤشّر لا يكرّر ولا يُسقط.
    await insertNotifications(c.userId, 7, '2026-01-01T00:00:00Z');
    const seen: string[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const res = await api
        .get('/api/notifications')
        .query({ limit: 3, ...(before ? { before } : {}) })
        .set(bearer(c.token))
        .expect(200);
      seen.push(...res.body.data.items.map((n: { id: string }) => n.id));
      expect(res.body.data.unread).toBe(7); // عدد الكل لا الصفحة
      before = res.body.data.nextCursor;
      pages += 1;
    } while (before && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it('a new notification arriving between pages does not shift the next page', async () => {
    const c = await registerAndLogin();
    await insertNotifications(c.userId, 4, '2026-01-01T00:00:00Z');
    const first = await api.get('/api/notifications').query({ limit: 2 }).set(bearer(c.token)).expect(200);
    await insertNotifications(c.userId, 1); // أحدث من الكل
    const second = await api
      .get('/api/notifications')
      .query({ limit: 2, before: first.body.data.nextCursor })
      .set(bearer(c.token))
      .expect(200);
    const ids = [...first.body.data.items, ...second.body.data.items].map((n: { id: string }) => n.id);
    expect(new Set(ids).size).toBe(4);
    expect(second.body.data.nextCursor).toBeNull();
  });

  it('a cursor that is not mine (or not a notification) is 400, not an empty page', async () => {
    const a = await registerAndLogin();
    const b = await registerAndLogin();
    await insertNotifications(a.userId, 1);
    const [aOwn] = (await api.get('/api/notifications').set(bearer(a.token)).expect(200)).body.data.items;
    await api.get('/api/notifications').query({ before: aOwn.id }).set(bearer(b.token)).expect(400);
    await api.get('/api/notifications').query({ before: randomUUID() }).set(bearer(b.token)).expect(400);
    await api.get('/api/notifications').query({ before: 'nope' }).set(bearer(b.token)).expect(400);
    await api.get('/api/notifications').query({ limit: 0 }).set(bearer(b.token)).expect(400);
    await api.get('/api/notifications').query({ limit: 101 }).set(bearer(b.token)).expect(400);
  });

  it('the last item of a page is a valid cursor even when it is the oldest (empty last page)', async () => {
    const c = await registerAndLogin();
    await insertNotifications(c.userId, 2);
    const items = (await api.get('/api/notifications').set(bearer(c.token)).expect(200)).body.data.items;
    const after = await api
      .get('/api/notifications')
      .query({ before: items[items.length - 1].id })
      .set(bearer(c.token))
      .expect(200);
    expect(after.body.data).toMatchObject({ items: [], nextCursor: null });
  });
});

describe('push delivery — provider rejection and session-bound devices', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a configuration rejection (wrong Firebase project) fails the row with its code and keeps every token active', async () => {
    const c = await registerAndLogin();
    const device = deviceToken('mismatch');
    await registerDevice(c.token, device);
    await insertNotifications(c.userId, 1);
    const { provider: p } = provider(({ tokens }) => ({
      sent: 0,
      invalidTokens: [],
      transientFailures: 0,
      rejected: tokens.length,
      rejectionCode: 'SENDER_ID_MISMATCH',
    }));
    await dispatchPushOutbox({ provider: p, batchSize: 100_000 });
    expect((await outboxOf(c.userId))[0]).toMatchObject({
      status: 'failed',
      last_error: 'provider_rejected:SENDER_ID_MISMATCH',
    });
    const { rows } = await db.query('SELECT is_active FROM device_tokens WHERE token = $1', [device]);
    expect(rows[0]).toEqual({ is_active: true });
  });

  it('a device whose session was logged out elsewhere is not sent to, even if still flagged active', async () => {
    const c = await registerAndLogin();
    const device = deviceToken('revoked');
    await registerDevice(c.token, device);
    // الجلسة تُبطَل مباشرةً في القاعدة (كأنّ إلغاء تسجيل الجهاز فاته) — الجهاز يبقى «فعّالاً».
    await db.query(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'logout'
        WHERE id = (SELECT session_id FROM device_tokens WHERE token = $1)`,
      [device],
    );
    await insertNotifications(c.userId, 1);
    const { provider: p, calls } = provider();
    await dispatchPushOutbox({ provider: p, batchSize: 100_000 });
    expect(calls.some((m) => m.tokens.includes(device))).toBe(false);
    expect((await outboxOf(c.userId))[0]).toMatchObject({ status: 'skipped', last_error: 'no_devices' });
  });

  it('a pre-104 registration (no session) is still sent to', async () => {
    const c = await registerAndLogin();
    const device = deviceToken('legacy');
    await registerDevice(c.token, device);
    await db.query('UPDATE device_tokens SET session_id = NULL WHERE token = $1', [device]);
    await insertNotifications(c.userId, 1);
    const { provider: p, calls } = provider();
    await dispatchPushOutbox({ provider: p, batchSize: 100_000 });
    expect(calls.some((m) => m.tokens.includes(device))).toBe(true);
  });

  it('pruning a long-expired session deactivates its devices first (no fallback to "legacy")', async () => {
    const c = await registerAndLogin();
    const device = deviceToken('pruned');
    await registerDevice(c.token, device);
    await db.query(
      `UPDATE auth_sessions SET expires_at = now() - interval '400 days'
        WHERE id = (SELECT session_id FROM device_tokens WHERE token = $1)`,
      [device],
    );
    await authSessionRepo.prune(db);
    const { rows } = await db.query('SELECT is_active, session_id FROM device_tokens WHERE token = $1', [device]);
    expect(rows[0]).toEqual({ is_active: false, session_id: null });
  });
});

describe('dashboard — push reach before and after a broadcast', () => {
  let adminToken: string;
  beforeAll(async () => {
    adminToken = await createAdminUser();
  });

  it('audience preview reports in-app recipients, provider readiness and who a push can actually reach', async () => {
    const noDevice = await registerAndLogin();
    const offersOff = await registerAndLogin();
    const reachable = await registerAndLogin();
    await registerDevice(offersOff.token, deviceToken('off'));
    await registerDevice(reachable.token, deviceToken('on'));
    await api.patch('/api/notifications/prefs').set(bearer(reachable.token)).send({ key: 'offers', enabled: true }).expect(200);

    const res = await api
      .post('/api/admin/notifications/audience')
      .set(bearer(adminToken))
      .send({ audience: 'users', userIds: [noDevice.userId, offersOff.userId, reachable.userId] })
      .expect(200);
    expect(res.body.data).toMatchObject({
      recipients: 3,
      push: { withDevice: 2, eligible: 1 },
    });
    expect(typeof res.body.data.push.configured).toBe('boolean');
    expect(typeof res.body.data.push.delivers).toBe('boolean');
    expect(typeof res.body.data.push.provider).toBe('string');
  });

  it('the broadcast reply says created in-app vs. push-eligible — never "delivered"', async () => {
    const reachable = await registerAndLogin();
    const silent = await registerAndLogin();
    await registerDevice(reachable.token, deviceToken('b-on'));
    await api.patch('/api/notifications/prefs').set(bearer(reachable.token)).send({ key: 'offers', enabled: true }).expect(200);
    const res = await api
      .post('/api/admin/notifications/broadcast')
      .set(bearer(adminToken))
      .set('Idempotency-Key', randomUUID())
      .send({ audience: 'users', userIds: [reachable.userId, silent.userId], title: 'بثّ', body: 'نص' })
      .expect(201);
    expect(res.body.data).toMatchObject({
      recipients: 2,
      replayed: false,
      push: { queued: 2, eligible: 1 },
    });
    expect(res.body.data).not.toHaveProperty('delivered');
  });
});
