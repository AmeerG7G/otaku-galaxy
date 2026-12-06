import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CHECK_TOPIC,
  classifyValidateResponse,
  expectedProjectArg,
  maskEmail,
} from '../scripts/pushCheck.js';
import { config, resolvePushCustomerAudience } from '../src/config/index.js';
import { db } from '../src/database/pool.js';
import { dispatchPushOutbox } from '../src/jobs/pushOutboxJob.js';
import { rollUpPushOutbox } from '../src/services/push/rollup.js';
import type { PushMessage, PushProvider } from '../src/services/push/index.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * STEP 99 — في الإنتاج: ضبطُ FCM لا يعني الدفعَ للزبائن.
 *
 * `PUSH_CUSTOMER_AUDIENCE=test_accounts` (افتراضيّ prod) يحصر الدفع للزبائن في
 * `PUSH_TEST_USER_IDS`؛ البقية `skipped: test_mode` بلا مساسٍ بالإشعار داخل
 * التطبيق. التحويل إلى `all` لا يُطلق ما تُخطّي قبله.
 */

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
let seq = 0;
const deviceToken = (label: string) => `test-device-s99-${label}-${Date.now()}-${seq++}`.padEnd(48, 'q');

let adminToken: string;
const saved = { audience: config.push.customerAudience, ids: new Set(config.push.testUserIds) };

function setAudience(audience: 'all' | 'test_accounts', ids: string[] = []) {
  config.push.customerAudience = audience;
  config.push.testUserIds.clear();
  for (const id of ids) config.push.testUserIds.add(id);
}

const recorder = () => {
  const calls: PushMessage[] = [];
  const provider: PushProvider = {
    name: 'recording',
    async send(message) {
      calls.push(message);
      return { sent: message.tokens.length, invalidTokens: [], acceptedTokens: message.tokens, transientTokens: [] };
    },
  };
  return { calls, provider };
};

async function customerWithDevice(label: string) {
  const c = await registerAndLogin();
  const token = deviceToken(label);
  await api.post('/api/devices').set(bearer(c.token)).send({ token, platform: 'android' }).expect(200);
  await api.patch('/api/notifications/prefs').set(bearer(c.token)).send({ key: 'offers', enabled: true }).expect(200);
  return { ...c, device: token };
}

async function outboxOf(userId: string, title: string) {
  const { rows } = await db.query<{ status: string; last_error: string | null }>(
    `SELECT o.status, o.last_error FROM push_outbox o
       JOIN notifications n ON n.id = o.notification_id
      WHERE n.user_id = $1 AND n.title = $2`,
    [userId, title],
  );
  return rows;
}

beforeAll(async () => {
  adminToken = await createAdminUser();
});

afterEach(() => {
  setAudience(saved.audience, [...saved.ids]);
});

afterAll(async () => {
  await purgeTestUsers();
});

describe('default audience per environment', () => {
  it('prod starts in test_accounts; staging/dev in all; an explicit value wins', () => {
    expect(resolvePushCustomerAudience(undefined, 'prod')).toBe('test_accounts');
    expect(resolvePushCustomerAudience('', 'prod')).toBe('test_accounts');
    expect(resolvePushCustomerAudience(undefined, 'staging')).toBe('all');
    expect(resolvePushCustomerAudience(undefined, 'dev')).toBe('all');
    expect(resolvePushCustomerAudience(' ALL ', 'prod')).toBe('all');
  });

  it('the production env template ships in test_accounts with no test ids', () => {
    const tpl = readFileSync(path.resolve(__dirname, '../.env.prod.example'), 'utf8');
    expect(tpl).toMatch(/^PUSH_CUSTOMER_AUDIENCE=test_accounts$/m);
    expect(tpl).toMatch(/^PUSH_TEST_USER_IDS=$/m);
  });
});

describe('test_accounts: only allowlisted customers get the push', () => {
  it('a broadcast reaches the test account’s phone only; everyone keeps the in-app notification', async () => {
    const tester = await customerWithDevice('tester');
    const other = await customerWithDevice('other');
    setAudience('test_accounts', [tester.userId]);
    const title = `بث وضع الاختبار ${randomUUID().slice(0, 8)}`;
    await api
      .post('/api/admin/notifications/broadcast')
      .set(bearer(adminToken))
      .set('Idempotency-Key', randomUUID())
      .send({ audience: 'users', userIds: [tester.userId, other.userId], title, body: 'نص' })
      .expect(201);

    const { calls, provider } = recorder();
    await dispatchPushOutbox({ provider, batchSize: 100_000 });
    expect(calls.some((m) => m.tokens.includes(tester.device))).toBe(true);
    expect(calls.some((m) => m.tokens.includes(other.device))).toBe(false);
    expect(await outboxOf(tester.userId, title)).toEqual([{ status: 'sent', last_error: null }]);
    expect(await outboxOf(other.userId, title)).toEqual([{ status: 'skipped', last_error: 'test_mode' }]);

    const inApp = await api.get('/api/notifications').set(bearer(other.token)).expect(200);
    expect(inApp.body.data.items.some((n: { title: string }) => n.title === title)).toBe(true);
  });

  it('transactional pushes are gated the same way (an order update to a non-test customer is not pushed)', async () => {
    const c = await customerWithDevice('txn');
    setAudience('test_accounts', []);
    await db.query(
      `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'orderAccepted', 'قبول تجريبي', 'نص')`,
      [c.userId],
    );
    const { calls, provider } = recorder();
    await dispatchPushOutbox({ provider, batchSize: 100_000 });
    expect(calls.some((m) => m.tokens.includes(c.device))).toBe(false);
    expect(await outboxOf(c.userId, 'قبول تجريبي')).toEqual([{ status: 'skipped', last_error: 'test_mode' }]);
  });

  it('switching to all afterwards never re-sends what was skipped (no burst on enable)', async () => {
    const c = await customerWithDevice('burst');
    setAudience('test_accounts', []);
    await db.query(
      `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'promotion', 'قبل التفعيل', 'نص')`,
      [c.userId],
    );
    await dispatchPushOutbox({ provider: recorder().provider, batchSize: 100_000 });

    setAudience('all');
    const after = recorder();
    await dispatchPushOutbox({ provider: after.provider, batchSize: 100_000 });
    expect(after.calls.some((m) => m.tokens.includes(c.device))).toBe(false);

    await db.query(
      `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'promotion', 'بعد التفعيل', 'نص')`,
      [c.userId],
    );
    await dispatchPushOutbox({ provider: after.provider, batchSize: 100_000 });
    expect(after.calls.filter((m) => m.tokens.includes(c.device))).toHaveLength(1);
  });

  it('admin pushes (staff devices) are not affected by the customer audience', async () => {
    setAudience('test_accounts', []);
    const { rows } = await db.query<{ id: string }>(`SELECT id::text FROM users WHERE role = 'admin' LIMIT 1`);
    expect(rows).toHaveLength(1);
    // البوابة في `deliver` مشروطة بـ`!isAdmin` — يحرسها هذا الاختبار من مصدرها.
    const job = readFileSync(path.resolve(__dirname, '../src/jobs/pushOutboxJob.ts'), 'utf8');
    expect(job).toMatch(/if \(!isAdmin && !customerPushAllowed\(row\.user_id\)\)/);
  });

  it('a single-customer message says the push is held by test mode; the status endpoint shows the mode', async () => {
    const c = await customerWithDevice('single');
    setAudience('test_accounts', []);
    const res = await api
      .post('/api/admin/notifications')
      .set(bearer(adminToken))
      .send({ userId: c.userId, title: 'رسالة فردية', body: 'نص' })
      .expect(201);
    expect(res.body.data.push).toMatchObject({ eligible: false, reason: 'test_mode' });

    const status = await api.get('/api/admin/push/status').set(bearer(adminToken)).expect(200);
    expect(status.body.data).toMatchObject({ customerAudience: 'test_accounts', testAccounts: 0 });
    expect(JSON.stringify(status.body)).not.toContain(c.userId);
  });

  it('test_mode rows are counted (as «not enabled»), keeping the daily-stats equation', async () => {
    const c = await registerAndLogin();
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'promotion', 'إحصاء وضع الاختبار', 'نص')
         RETURNING id::text`,
        [c.userId],
      );
      await client.query(
        `UPDATE push_outbox SET created_at = '2002-05-05T09:00:00Z', status = 'skipped', last_error = 'test_mode'
          WHERE notification_id = $1`,
        [rows[0]!.id],
      );
      await rollUpPushOutbox(client, { tz: 'Asia/Baghdad', today: '2002-05-10', transactional: false });
      const stats = await client.query<{ created: number; skipped_not_configured: number }>(
        `SELECT created, skipped_not_configured FROM notification_daily_stats
          WHERE stat_date = '2002-05-05' AND notif_type = 'promotion' AND campaign_id IS NULL`,
      );
      expect(stats.rows[0]).toEqual({ created: 1, skipped_not_configured: 1 });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

describe('server credential self-check (scripts/pushCheck.ts)', () => {
  it('classifies FCM answers into actionable causes without echoing error text', () => {
    expect(classifyValidateResponse(200, { name: 'projects/x/messages/fake' })).toEqual({ ok: true });
    const disabled = classifyValidateResponse(403, {
      error: { status: 'PERMISSION_DENIED', message: 'secret-ish text', details: [{ reason: 'SERVICE_DISABLED' }] },
    });
    expect(disabled).toMatchObject({ ok: false, reasons: ['SERVICE_DISABLED'] });
    expect(JSON.stringify(disabled)).not.toContain('secret-ish');
    expect((disabled as { hint: string }).hint).toMatch(/غير مفعّلة/);
    expect((classifyValidateResponse(403, { error: { status: 'PERMISSION_DENIED' } }) as { hint: string }).hint).toMatch(
      /Firebase Cloud Messaging API Admin/,
    );
    expect(classifyValidateResponse(404, { error: { status: 'NOT_FOUND' } })).toMatchObject({ ok: false, httpStatus: 404 });
    expect(classifyValidateResponse(401, null)).toMatchObject({ ok: false });
  });

  it('never prints the key or the full service-account email; checks the expected project', () => {
    expect(maskEmail('fcm-sender@otaku-galaxy-prod.iam.gserviceaccount.com')).toBe(
      'f…@otaku-galaxy-prod.iam.gserviceaccount.com',
    );
    expect(expectedProjectArg(['--expect-project=otaku-galaxy-prod'])).toBe('otaku-galaxy-prod');
    expect(expectedProjectArg([])).toBeNull();
    expect(CHECK_TOPIC).toBe('og-credential-check');
    const src = readFileSync(path.resolve(__dirname, '../scripts/pushCheck.ts'), 'utf8');
    expect(src).not.toMatch(/console\.(log|error)\([^)]*(privateKey|accessToken)/);
    expect(src).toMatch(/validate_only: true/);
  });
});

describe('audience preview in test mode', () => {
  it('«eligible» counts only test accounts, and the preview says which mode it is in', async () => {
    const tester = await customerWithDevice('pv-t');
    const other = await customerWithDevice('pv-o');
    setAudience('test_accounts', [tester.userId]);
    const res = await api
      .post('/api/admin/notifications/audience')
      .set(bearer(adminToken))
      .send({ audience: 'users', userIds: [tester.userId, other.userId] })
      .expect(200);
    expect(res.body.data).toMatchObject({ recipients: 2 });
    expect(res.body.data.push).toMatchObject({ withDevice: 2, eligible: 1, customerAudience: 'test_accounts', testAccounts: 1 });

    setAudience('all');
    const all = await api
      .post('/api/admin/notifications/audience')
      .set(bearer(adminToken))
      .send({ audience: 'users', userIds: [tester.userId, other.userId] })
      .expect(200);
    expect(all.body.data.push).toMatchObject({ eligible: 2, customerAudience: 'all' });
  });
});
