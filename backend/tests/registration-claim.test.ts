import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { REGISTRATION_CLAIM_TTL_DAYS } from '../src/services/registrationClaimService.js';
import { api, createAdminUser, purgeTestUsers, registeredUser } from './helpers.js';

/**
 * الدخول التلقائي بعد موافقة الإدارة — دورة «تذكرة التسجيل» كاملةً.
 *
 * ═══ ما يُثبته هذا الملف ═══
 * - `/register` يعيد تذكرةً (معرّف + سرّ) والقاعدة لا تحفظ إلا تجزئة السرّ؛ لا
 *   كلمة مرور ولا توكن في أي ردٍّ قبل الموافقة.
 * - معلَّق ← ‏202 `pending` والتذكرة باقية؛ موافَق ← ‏200 `{token, user}` بعقد
 *   الدخول نفسه، والتوكن يعمل على مسارٍ محميّ؛ مرةً واحدة فقط.
 * - مرفوض ← ‏403 `ACCOUNT_REQUEST_REJECTED`؛ والتسجيل من جديد بعد الرفض يُميت
 *   التذكرة القديمة.
 * - سرٌّ خاطئ، معرّفٌ مجهول أو مشوّه، تذكرةٌ منتهية أو مستهلكة، إعادة تعيين
 *   كلمة المرور، الإيقاف — كلها ‏410 `REGISTRATION_CLAIM_INVALID` بردٍّ واحد،
 *   والحساب والطلب لا يُمسّان (الدخول اليدوي يعمل).
 * - استئناف طلبٍ معلَّق بكلمةٍ أخرى (من يعرف الرقم فقط) لا يأخذ تذكرة؛ ولا
 *   يُميت تذكرة صاحب الطلب.
 * - استبدالان متزامنان بالتذكرة نفسها: جلسةٌ واحدة.
 */

const PASSWORD = 'amber-falcon-482';
let adminToken: string;
const admin = () => ({ Authorization: `Bearer ${adminToken}` });

function freshPhone() {
  return `077${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
}

interface Registered {
  phone: string;
  userId: string;
  requestId: string;
  claim: { id: string; secret: string; expiresAt: string };
}

async function register(overrides: Partial<{ phone: string; password: string; username: string }> = {}): Promise<Registered> {
  const body = { username: 'زبون تلقائي', phone: freshPhone(), password: PASSWORD, gender: 'male', ...overrides };
  const res = await api.post('/api/auth/register').send(body).expect(202);
  expect(res.body.data.user).toBeUndefined();
  const user = await registeredUser(body.phone);
  return {
    phone: body.phone,
    userId: user.id,
    requestId: res.body.data.request.id,
    claim: res.body.data.claim,
  };
}

const claimWith = (claim: { id: string; secret: string }) =>
  api.post('/api/auth/register/claim').send({ claimId: claim.id, secret: claim.secret });

const approve = (requestId: string) =>
  api.post(`/api/admin/account-requests/${requestId}/approve`).set(admin()).send({}).expect(200);

beforeAll(async () => {
  await purgeTestUsers();
  adminToken = await createAdminUser();
});
afterAll(async () => {
  await purgeTestUsers();
});

describe('[CRITICAL] من التسجيل إلى الدخول التلقائي', () => {
  it('التسجيل يعيد تذكرة — والقاعدة تحفظ تجزئة السرّ وحدها', async () => {
    const r = await register();
    expect(r.claim.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.claim.secret.length).toBeGreaterThanOrEqual(40);
    const days = (Date.parse(r.claim.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(REGISTRATION_CLAIM_TTL_DAYS - 1);
    expect(days).toBeLessThanOrEqual(REGISTRATION_CLAIM_TTL_DAYS);

    const { rows } = await db.query('SELECT * FROM registration_claims WHERE id = $1', [r.claim.id]);
    expect(rows).toHaveLength(1);
    const stored = JSON.stringify(rows[0]);
    expect(stored).not.toContain(r.claim.secret);
    expect(stored).not.toContain(PASSWORD);
    expect(rows[0].user_id).toBe(r.userId);
    expect(rows[0].account_request_id).toBe(r.requestId);
  });

  it('[CRITICAL] معلَّق ← 202 بلا توكن؛ بعد الموافقة ← جلسةٌ عاملة بعقد الدخول؛ ثم لا شيء', async () => {
    const r = await register();

    for (let i = 0; i < 2; i++) {
      const pending = await claimWith(r.claim).expect(202);
      expect(pending.body.data).toEqual({ status: 'pending', expiresAt: r.claim.expiresAt });
      expect(JSON.stringify(pending.body)).not.toMatch(/token/i);
    }

    await approve(r.requestId);

    const ok = await claimWith(r.claim).expect(200);
    expect(Object.keys(ok.body.data).sort()).toEqual(['token', 'user']);
    expect(ok.body.data.user.id).toBe(r.userId);
    expect(JSON.stringify(ok.body)).not.toContain(PASSWORD);

    const me = await api.get('/api/auth/me').set({ Authorization: `Bearer ${ok.body.data.token}` }).expect(200);
    expect(me.body.data.user.id).toBe(r.userId);

    // مرةً واحدة: التذكرة استُهلكت.
    const again = await claimWith(r.claim).expect(410);
    expect(again.body.error.code).toBe('REGISTRATION_CLAIM_INVALID');

    // والحساب نفسه يدخل بكلمته كالمعتاد.
    await api.post('/api/auth/login').send({ phone: r.phone, password: PASSWORD }).expect(200);
  });

  it('[CRITICAL] الرفض ← 403 ACCOUNT_REQUEST_REJECTED، ولا جلسة', async () => {
    const r = await register();
    await api.post(`/api/admin/account-requests/${r.requestId}/reject`).set(admin()).send({}).expect(200);
    const res = await claimWith(r.claim).expect(403);
    expect(res.body.error.code).toBe('ACCOUNT_REQUEST_REJECTED');
    expect(JSON.stringify(res.body)).not.toMatch(/"token"/);
  });

  it('[SECURITY] التسجيل من جديد بعد الرفض يُميت التذكرة القديمة — والجديدة تعمل', async () => {
    const first = await register();
    await api.post(`/api/admin/account-requests/${first.requestId}/reject`).set(admin()).send({}).expect(200);
    const second = await register({ phone: first.phone, password: 'second-owner-pass-9' });
    expect(second.claim).toBeTruthy();
    await approve(second.requestId);

    expect((await claimWith(first.claim).expect(403)).body.error.code).toBe('ACCOUNT_REQUEST_REJECTED');
    await claimWith(second.claim).expect(200);
  });
});

describe('[SECURITY] من لا يملك السرّ لا يعرف شيئاً', () => {
  it('سرٌّ خاطئ، معرّفٌ مجهول أو مشوّه ← 410 بالردّ نفسه، حتى بعد الموافقة', async () => {
    const r = await register();
    await approve(r.requestId);
    const bodies = [
      { claimId: r.claim.id, secret: `${r.claim.secret.slice(0, -1)}x` },
      { claimId: r.claim.id, secret: '' },
      { claimId: '00000000-0000-4000-8000-000000000000', secret: r.claim.secret },
      { claimId: 'not-a-uuid', secret: r.claim.secret },
    ];
    for (const body of bodies) {
      const res = await api.post('/api/auth/register/claim').send(body);
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe('REGISTRATION_CLAIM_INVALID');
      expect(JSON.stringify(res.body)).not.toMatch(/"token"/);
    }
    // ولم يُستهلك شيء: صاحب السرّ يدخل.
    await claimWith(r.claim).expect(200);
  });

  it('[CRITICAL] استئناف طلبٍ معلَّق بكلمةٍ أخرى لا يأخذ تذكرة ولا يُميت تذكرة صاحبه', async () => {
    const owner = await register();
    const intruder = await api
      .post('/api/auth/register')
      .send({ username: 'دخيل', phone: owner.phone, password: 'intruder-pass-77', gender: 'male' })
      .expect(202);
    // تذكرةٌ وهمية بالشكل نفسه (لا تكشف صحة الكلمة)، ولا تفتح جلسةً قبل الموافقة ولا بعدها.
    expect(intruder.body.data.claim).toEqual(
      expect.objectContaining({ id: expect.any(String), secret: expect.any(String), expiresAt: expect.any(String) }),
    );
    expect(intruder.body.data.request.id).toBe(owner.requestId);

    await approve(owner.requestId);
    const intruderClaim = await claimWith(intruder.body.data.claim).expect(410);
    expect(intruderClaim.body.error.code).toBe('REGISTRATION_CLAIM_INVALID');
    const ok = await claimWith(owner.claim).expect(200);
    expect(ok.body.data.user.id).toBe(owner.userId);
    // الكلمة الأولى هي كلمة الحساب، لا كلمة الدخيل.
    await api.post('/api/auth/login').send({ phone: owner.phone, password: 'intruder-pass-77' }).expect(401);
  });

  it('استئناف المعلَّق بالكلمة نفسها (إعادة تثبيت/ردٌّ ضائع) يأخذ تذكرةً جديدة صالحة', async () => {
    const r = await register();
    const resumed = await api
      .post('/api/auth/register')
      .send({ username: 'زبون تلقائي', phone: r.phone, password: PASSWORD, gender: 'male' })
      .expect(202);
    const second = resumed.body.data.claim as Registered['claim'];
    expect(second.id).not.toBe(r.claim.id);
    await approve(r.requestId);
    await claimWith(second).expect(200);
    // جلسةٌ واحدة لكل موافقة: الاستبدال استهلك تذاكر الحساب كلها.
    await claimWith(r.claim).expect(410);
  });
});

describe('[SECURITY] ما يُميت التذكرة — والحساب يبقى', () => {
  it('تذكرةٌ منتهية ← 410، والدخول اليدوي يعمل', async () => {
    const r = await register();
    await approve(r.requestId);
    await db.query(
      `UPDATE registration_claims SET created_at = now() - interval '40 days', expires_at = now() - interval '1 second' WHERE id = $1`,
      [r.claim.id],
    );
    expect((await claimWith(r.claim).expect(410)).body.error.code).toBe('REGISTRATION_CLAIM_INVALID');
    await api.post('/api/auth/login').send({ phone: r.phone, password: PASSWORD }).expect(200);
  });

  it('[CRITICAL] كلمة مرورٍ وضعتها الإدارة (إعادة تعيين) تُميت التذكرة — حتى وهي معلَّقة', async () => {
    const r = await register();
    await approve(r.requestId);
    await api
      .patch(`/api/admin/customers/${r.userId}/password`)
      .set(admin())
      .send({ newPassword: 'admin-set-pass-55' })
      .expect(200);
    expect((await claimWith(r.claim).expect(410)).body.error.code).toBe('REGISTRATION_CLAIM_INVALID');
  });

  it('[CRITICAL] الإيقاف (إبطال الجلسات) يُميت التذكرة — ولا جلسة لحسابٍ موقوف', async () => {
    const r = await register();
    await approve(r.requestId);
    await api.patch(`/api/admin/users/${r.userId}/active`).set(admin()).send({ isActive: false }).expect(200);
    const res = await claimWith(r.claim);
    expect([403, 410]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toMatch(/"token"/);
    // وإعادة التفعيل لا تُحيي التذكرة: الإيقاف أبطل كل ما صدر قبله.
    await api.patch(`/api/admin/users/${r.userId}/active`).set(admin()).send({ isActive: true }).expect(200);
    await claimWith(r.claim).expect(410);
  });

  it('[CONCURRENCY] ثلاثة استبدالاتٍ متزامنة بالتذكرة نفسها — جلسةٌ واحدة', async () => {
    const r = await register();
    await approve(r.requestId);
    // حاجزٌ حتميّ: قفل صفّ الحساب يحبس الثلاثة بعد أن تجاوزت كلها الفحص
    // الأوّل خارج المعاملة (التذكرة «حيّة» لها جميعاً)، ثم يُفلَت. بلا الحاجز
    // كانت الطلبات تتتابع فعلياً فيمرّ إسقاطُ فحص الاستهلاك تحت القفل.
    const barrier = await db.connect();
    await barrier.query('BEGIN');
    await barrier.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [r.userId]);
    // supertest كسول: `.then` يطلق الطلب فعلاً قبل انتظار الحاجز.
    const inflight = [1, 2, 3].map(() => claimWith(r.claim).then((res) => res));
    try {
      for (let i = 0; i < 500; i++) {
        const { rows } = await db.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if (rows[0]!.n === 3) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      await barrier.query('ROLLBACK');
      barrier.release();
    }
    const statuses = (await Promise.all(inflight)).map((res) => res.status).sort();
    expect(statuses).toEqual([200, 410, 410]);
  });
});
