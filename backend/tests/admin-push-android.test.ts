import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '../src/database/pool.js';
import { dispatchPushOutbox, MAX_PUSH_ATTEMPTS, mergePushResults, tokenHash } from '../src/jobs/pushOutboxJob.js';
import { pushOutboxRepo } from '../src/repositories/pushOutboxRepo.js';
import {
  ADMIN_ANDROID_CHANNEL_ID,
  FcmPushProvider,
  GOOGLE_TOKEN_URL,
  type PushMessage,
  type PushProvider,
} from '../src/services/push/index.js';
import { api, createSubAdmin, purgeSubAdmins } from './helpers.js';

/**
 * تطبيق «إشعارات الإدارة» على أندرويد (`admin_notifier/`): جهاز مسؤولٍ بمنصّة
 * `android` يأخذ إشعاراً يعرضه النظام ولو كان التطبيق مغلقاً، وجهاز اللوحة
 * (`web`) يبقى على رسالة البيانات لعامل الخدمة. كل ضمانات أجهزة المسؤول باقية:
 * ربط الجهاز بالجلسة (٠٨٢)، التفضيلات، إعادة المحاولة لكل جهاز (STEP 97)،
 * وتعطيل الرموز الميتة.
 *
 * قاعدةٌ فارغة بلا بذور: كل صفٍّ هنا يُنشأ ويُحذف في هذا الملف.
 */

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let seq = 0;
const deviceToken = (label: string) => `test-admin-android-${label}-${Date.now()}-${seq++}`.padEnd(40, 'x');

const dispatch = (provider: PushProvider) => dispatchPushOutbox({ provider, batchSize: 100_000 });

/** مزوّدٌ يذكر كل رمز: يقبل ما لم يُذكر، ويفشل عابراً ما في `failing`، ويُبطل ما في `invalid`. */
function perDeviceProvider(opts: { failing?: () => Set<string>; invalid?: () => Set<string>; throwsFor?: () => Set<string> } = {}) {
  const calls: PushMessage[] = [];
  const provider: PushProvider = {
    name: 'per-device',
    async send(message) {
      calls.push(message);
      if (message.tokens.some((t) => opts.throwsFor?.().has(t))) throw new Error('network down');
      const bad = opts.failing?.() ?? new Set<string>();
      const dead = opts.invalid?.() ?? new Set<string>();
      const acceptedTokens = message.tokens.filter((t) => !bad.has(t) && !dead.has(t));
      const transientTokens = message.tokens.filter((t) => bad.has(t));
      return {
        sent: acceptedTokens.length,
        invalidTokens: message.tokens.filter((t) => dead.has(t)),
        transientFailures: transientTokens.length,
        acceptedTokens,
        transientTokens,
      };
    },
  };
  return { provider, calls };
}

async function registerAdminDevice(token: string, device: string, platform: 'web' | 'android') {
  await api.post('/api/admin/devices').set(bearer(token)).send({ token: device, platform }).expect(200);
}

async function enqueueNewOrder() {
  const orderId = randomUUID();
  await pushOutboxRepo.enqueueAdminEvent(db, {
    event: 'new_order',
    title: 'طلب جديد',
    body: 'وصل طلب جديد',
    data: { orderId, url: `/orders/${orderId}` },
  });
  return orderId;
}

async function adminRows(userId: string) {
  const { rows } = await db.query<{
    id: string;
    status: string;
    attempts: number;
    last_error: string | null;
    devices_accepted: number | null;
    accepted_token_hashes: string[];
  }>(
    `SELECT id::text, status, attempts, last_error, devices_accepted, accepted_token_hashes
       FROM push_outbox WHERE user_id = $1 AND audience = 'admin' ORDER BY push_outbox.id`,
    [userId],
  );
  return rows;
}

async function makeDue(userId: string) {
  await db.query(`UPDATE push_outbox SET next_attempt_at = now() WHERE user_id = $1 AND status = 'pending'`, [userId]);
}

const callsFor = (calls: PushMessage[], ...tokens: string[]) => calls.filter((m) => m.tokens.some((t) => tokens.includes(t)));

describe('admin push to the Android notifier app — system notification for android, data-only for web', () => {
  const created: string[] = [];
  let n = 9300;
  async function admin() {
    n += 1;
    const sub = await createSubAdmin(['orders'], { suffix: n });
    created.push(sub.userId);
    return sub;
  }

  afterAll(async () => {
    await db.query('DELETE FROM push_outbox WHERE user_id = ANY($1::uuid[])', [created]);
    await db.query('DELETE FROM admin_push_devices WHERE user_id = ANY($1::uuid[])', [created]);
    await db.query('DELETE FROM admin_notification_prefs WHERE user_id = ANY($1::uuid[])', [created]);
    await purgeSubAdmins();
  });

  it('one admin with a browser and the Android app: two messages — web data-only, android a notification on the admin channel', async () => {
    const a = await admin();
    const web = deviceToken('web');
    const phone = deviceToken('phone');
    await registerAdminDevice(a.token, web, 'web');
    await registerAdminDevice(a.token, phone, 'android');
    const orderId = await enqueueNewOrder();
    const { provider, calls } = perDeviceProvider();

    await dispatch(provider);

    const mine = callsFor(calls, web, phone);
    expect(mine).toHaveLength(2);
    const webCall = mine.find((m) => m.tokens.includes(web))!;
    const appCall = mine.find((m) => m.tokens.includes(phone))!;
    expect(webCall).toMatchObject({ tokens: [web], dataOnly: true });
    expect(webCall.androidChannelId).toBeUndefined();
    const [row] = await adminRows(a.userId);
    expect(appCall).toMatchObject({
      tokens: [phone],
      title: 'طلب جديد',
      body: 'وصل طلب جديد',
      dataOnly: false,
      androidChannelId: ADMIN_ANDROID_CHANNEL_ID,
      tag: `admin:${row!.id}`,
    });
    // مسار اللوحة يصل التطبيق ليفتحه عند النقر.
    expect(appCall.data).toMatchObject({ event: 'new_order', orderId, url: `/orders/${orderId}` });
    expect(row).toMatchObject({ status: 'sent', attempts: 1, devices_accepted: 2 });
  });

  it('an admin with only the Android app: one notification message, no data-only message', async () => {
    const a = await admin();
    const phone = deviceToken('only-phone');
    await registerAdminDevice(a.token, phone, 'android');
    await enqueueNewOrder();
    const { provider, calls } = perDeviceProvider();
    await dispatch(provider);
    const mine = callsFor(calls, phone);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ dataOnly: false, androidChannelId: ADMIN_ANDROID_CHANNEL_ID });
    expect((await adminRows(a.userId))[0]).toMatchObject({ status: 'sent' });
  });

  it('[STEP 97] the Android send throws while the browser accepted: retried for the phone ONLY — the browser never gets it twice', async () => {
    const a = await admin();
    const web = deviceToken('web');
    const phone = deviceToken('phone');
    await registerAdminDevice(a.token, web, 'web');
    await registerAdminDevice(a.token, phone, 'android');
    await enqueueNewOrder();
    let throwing = new Set([phone]);
    const { provider, calls } = perDeviceProvider({ throwsFor: () => throwing });

    await dispatch(provider);
    let [row] = await adminRows(a.userId);
    expect(row).toMatchObject({ status: 'pending', attempts: 1, last_error: 'partial_transient:1' });
    expect(row!.accepted_token_hashes).toEqual([tokenHash(web)]);

    throwing = new Set();
    await makeDue(a.userId);
    await dispatch(provider);
    expect(callsFor(calls, web)).toHaveLength(1);
    const phoneCalls = callsFor(calls, phone);
    expect(phoneCalls).toHaveLength(2);
    expect(phoneCalls[1]).toMatchObject({ tokens: [phone], androidChannelId: ADMIN_ANDROID_CHANNEL_ID });
    [row] = await adminRows(a.userId);
    expect(row).toMatchObject({ status: 'sent', attempts: 2, devices_accepted: 2 });
  });

  it('both groups throw: the row is retried with the provider error, exactly as a single failed send', async () => {
    const a = await admin();
    const web = deviceToken('web');
    const phone = deviceToken('phone');
    await registerAdminDevice(a.token, web, 'web');
    await registerAdminDevice(a.token, phone, 'android');
    await enqueueNewOrder();
    const { provider } = perDeviceProvider({ throwsFor: () => new Set([web, phone]) });
    await dispatch(provider);
    expect((await adminRows(a.userId))[0]).toMatchObject({ status: 'pending', attempts: 1, last_error: 'network down' });
  });

  it('the phone keeps failing transiently: after the last attempt the row is sent (the browser got it), partial noted', async () => {
    const a = await admin();
    const web = deviceToken('web');
    const phone = deviceToken('phone');
    await registerAdminDevice(a.token, web, 'web');
    await registerAdminDevice(a.token, phone, 'android');
    await enqueueNewOrder();
    const { provider, calls } = perDeviceProvider({ failing: () => new Set([phone]) });
    for (let attempt = 1; attempt <= MAX_PUSH_ATTEMPTS; attempt += 1) {
      await dispatch(provider);
      if (attempt < MAX_PUSH_ATTEMPTS) await makeDue(a.userId);
    }
    expect((await adminRows(a.userId))[0]).toMatchObject({
      status: 'sent',
      attempts: MAX_PUSH_ATTEMPTS,
      devices_accepted: 1,
      last_error: 'partial:1',
    });
    expect(callsFor(calls, web)).toHaveLength(1);
  });

  it('an Android token FCM reports dead is deactivated in admin_push_devices; the browser one stays', async () => {
    const a = await admin();
    const web = deviceToken('web');
    const phone = deviceToken('dead-phone');
    await registerAdminDevice(a.token, web, 'web');
    await registerAdminDevice(a.token, phone, 'android');
    await enqueueNewOrder();
    const { provider } = perDeviceProvider({ invalid: () => new Set([phone]) });
    await dispatch(provider);
    const { rows } = await db.query<{ token: string; is_active: boolean }>(
      'SELECT token, is_active FROM admin_push_devices WHERE user_id = $1 ORDER BY token',
      [a.userId],
    );
    expect(Object.fromEntries(rows.map((r) => [r.token, r.is_active]))).toEqual({ [web]: true, [phone]: false });
    expect((await adminRows(a.userId))[0]).toMatchObject({ status: 'sent', devices_accepted: 1 });
  });

  it('[082] an Android device whose session expired gets nothing — no row, no send', async () => {
    const a = await admin();
    const phone = deviceToken('expired-phone');
    await registerAdminDevice(a.token, phone, 'android');
    await db.query(`UPDATE admin_push_devices SET session_expires_at = now() - interval '1 minute' WHERE token = $1`, [phone]);
    expect(await pushOutboxRepo.adminDevices(db, a.userId)).toEqual([]);
    await enqueueNewOrder();
    expect(await adminRows(a.userId)).toEqual([]);
  });

  it('[082] a device that expires after the event was queued is skipped no_devices at send time', async () => {
    const a = await admin();
    const phone = deviceToken('late-expiry');
    await registerAdminDevice(a.token, phone, 'android');
    await enqueueNewOrder();
    await db.query(`UPDATE admin_push_devices SET session_expires_at = now() - interval '1 minute' WHERE token = $1`, [phone]);
    const { provider, calls } = perDeviceProvider();
    await dispatch(provider);
    expect(callsFor(calls, phone)).toEqual([]);
    expect((await adminRows(a.userId))[0]).toMatchObject({ status: 'skipped', last_error: 'no_devices' });
  });

  it('[PREFS] an admin who turned «new_order» off gets no row for the Android app either', async () => {
    const a = await admin();
    await registerAdminDevice(a.token, deviceToken('prefs-phone'), 'android');
    await api.patch('/api/admin/notification-prefs').set(bearer(a.token)).send({ key: 'new_order', enabled: false }).expect(200);
    await enqueueNewOrder();
    expect(await adminRows(a.userId)).toEqual([]);
  });

  it('adminDevices returns each live device with its platform', async () => {
    const a = await admin();
    const web = deviceToken('w');
    const phone = deviceToken('p');
    await registerAdminDevice(a.token, web, 'web');
    await registerAdminDevice(a.token, phone, 'android');
    expect(await pushOutboxRepo.adminDevices(db, a.userId)).toEqual(
      expect.arrayContaining([
        { token: web, platform: 'web' },
        { token: phone, platform: 'android' },
      ]),
    );
    expect(await pushOutboxRepo.adminTokens(db, a.userId)).toEqual(expect.arrayContaining([web, phone]));
  });
});

describe('mergePushResults', () => {
  it('sums counts, concatenates tokens, keeps per-device tracking only when every part has it', () => {
    expect(
      mergePushResults([
        { sent: 1, invalidTokens: ['x'], transientFailures: 0, acceptedTokens: ['a'], transientTokens: [], retryAfterSeconds: 5 },
        { sent: 0, invalidTokens: [], transientFailures: 1, acceptedTokens: [], transientTokens: ['b'], rejected: 1, rejectionCode: 'NOT_FOUND', retryAfterSeconds: 30 },
      ]),
    ).toEqual({
      sent: 1,
      invalidTokens: ['x'],
      transientFailures: 1,
      acceptedTokens: ['a'],
      transientTokens: ['b'],
      rejected: 1,
      rejectionCode: 'NOT_FOUND',
      retryAfterSeconds: 30,
    });
    const untracked = mergePushResults([{ sent: 1, invalidTokens: [] }, { sent: 1, invalidTokens: [], acceptedTokens: ['a'] }]);
    expect(untracked.acceptedTokens).toBeUndefined();
    expect(untracked.sent).toBe(2);
  });
});

describe('FCM payload for the admin Android app (stubbed fetch, real RSA key)', () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const settings = { projectId: 'otaku-test', clientEmail: 'push@otaku-test.iam.gserviceaccount.com', privateKey, timeoutMs: 500 };

  function stubFetch() {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = url === GOOGLE_TOKEN_URL ? { access_token: 'ya29', expires_in: 3600 } : { name: 'projects/x/messages/1' };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    return calls;
  }

  afterEach(() => vi.unstubAllGlobals());

  it('a notification block (shown by Android when the app is killed) on the admin channel, tagged by the outbox row', async () => {
    const calls = stubFetch();
    await new FcmPushProvider(settings).send({
      tokens: ['phone'],
      title: 'طلب جديد',
      body: 'x',
      data: { url: '/orders/1', event: 'new_order' },
      dataOnly: false,
      androidChannelId: ADMIN_ANDROID_CHANNEL_ID,
      tag: 'admin:42',
    });
    const message = JSON.parse(String(calls.find((c) => c.url.includes('messages:send'))!.init.body)).message;
    expect(message.notification).toEqual({ title: 'طلب جديد', body: 'x' });
    expect(message.data).toEqual({ url: '/orders/1', event: 'new_order' });
    expect(message.android).toEqual({ priority: 'HIGH', notification: { channel_id: 'otaku_admin', tag: 'admin:42' } });
  });

  it('the customer payload is unchanged: default channel, notificationId tag wins over a passed tag', async () => {
    const calls = stubFetch();
    await new FcmPushProvider(settings).send({
      tokens: ['c'],
      title: 't',
      body: 'b',
      data: { notificationId: 'n-1' },
      tag: 'ignored',
    });
    const message = JSON.parse(String(calls.find((c) => c.url.includes('messages:send'))!.init.body)).message;
    expect(message.android.notification).toEqual({ channel_id: 'otaku_default', tag: 'n-1' });
  });
});
