import jwt from 'jsonwebtoken';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../src/config/index.js';
import { db } from '../src/database/pool.js';
import {
  ADMIN_SESSION_TTL_SECONDS,
  CUSTOMER_SESSION_TTL_SECONDS,
} from '../src/domain/session.js';
import { authSessionRepo, SESSION_ROW_RETENTION_DAYS } from '../src/repositories/authSessionRepo.js';
import { tokenSha256 } from '../src/services/sessionService.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin, TEST_PASSWORD } from './helpers.js';

/**
 * خروج الجهاز من الخادم — STEP 94 (هجرة ١٠٤).
 *
 * العقد:
 *  • كل دخولٍ جلسةٌ (`sid` في التوكن + صفّ في `auth_sessions`)، والتجديد يمدّ الصفّ نفسه.
 *  • `POST /auth/logout` يُبطل جلسة التوكن المرسَل وحدها — أجهزة الحساب الأخرى
 *    و`token_version` لا تُمسّ. الردّ ٢٠٠ دائماً لتوكنٍ صحيح التوقيع، و`revoked`
 *    يقول هل أنهى هذا الطلب جلسةً حيّة (الخروج الثاني: `false`).
 *  • جلسةٌ خرجت لا تُجدَّد، ولا يُحييها تجديدٌ سبق الخروج (المعرّف نفسه).
 *  • توكنٌ قديم بلا `sid` يبقى مقبولاً حتى يخرج به صاحبه — بتجزئته و`exp` الموثَّق.
 *  • صفٌّ غائب لتوكنٍ له `sid` = مُبطل (fail closed).
 */

const DAY = 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

type Claims = jwt.JwtPayload & { sub: string; role: string; phone: string; tv: number; sid?: string };
const decode = (token: string) => jwt.decode(token) as Claims;

/** توكنٌ للجلسة نفسها صدر قبل [ageSeconds] — ليبلغ عمرَ التجديد بلا انتظار. */
function agedWithSid(source: string, ageSeconds: number, ttl = CUSTOMER_SESSION_TTL_SECONDS) {
  const { sub, role, phone, tv, sid } = decode(source);
  const iat = now() - ageSeconds;
  return jwt.sign({ sub, role, phone, tv, sid, iat, exp: iat + ttl }, config.jwtSecret);
}

/** توكنٌ «قديم» كما أصدره الخادم قبل STEP 94: بلا `sid`. */
function legacyToken(source: string, ageSeconds = 2 * DAY, ttl = CUSTOMER_SESSION_TTL_SECONDS) {
  const { sub, role, phone, tv } = decode(source);
  const iat = now() - ageSeconds;
  return jwt.sign({ sub, role, phone, tv, iat, exp: iat + ttl }, config.jwtSecret);
}

const me = (token: string) => api.get('/api/auth/me').set(bearer(token));
const logout = (token?: string) => {
  const req = api.post('/api/auth/logout');
  return token ? req.set(bearer(token)) : req;
};
const renew = (token: string) => api.post('/api/auth/session/renew').set(bearer(token));
const login = (phone: string) => api.post('/api/auth/login').send({ phone, password: TEST_PASSWORD }).expect(200);

async function sessionRow(id: string) {
  const { rows } = await db.query<{
    user_id: string;
    expires_at: Date;
    revoked_at: Date | null;
    revoked_reason: string | null;
    legacy_token_sha256: Buffer | null;
    last_renewed_at: Date | null;
  }>('SELECT * FROM auth_sessions WHERE id = $1', [id]);
  return rows[0];
}

async function tokenVersion(userId: string) {
  const { rows } = await db.query<{ token_version: number }>('SELECT token_version FROM users WHERE id = $1', [userId]);
  return rows[0]!.token_version;
}

/** ينتظر طلباً يقف على قفل صفٍّ عند عبارةٍ تبدأ بـ[prefix] (نمط حاجز pg_stat_activity). */
async function waitForLockWaiter(prefix: string) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const { rows } = await db.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
      [`${prefix}%`],
    );
    if (rows[0]!.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`لا طلب ينتظر قفلاً عند: ${prefix}`);
}

/** عميلٌ مستقل يمسك معاملةً مفتوحة — «الطرف الذي سبق» في اختبارات التزامن. */
async function heldTransaction() {
  const client = new pg.Client({ connectionString: config.testDatabaseUrl });
  await client.connect();
  await client.query('BEGIN');
  return {
    client,
    commit: async () => {
      await client.query('COMMIT');
      await client.end();
    },
  };
}

afterAll(async () => {
  await purgeTestUsers();
});

describe('كل دخولٍ جلسة', () => {
  it('[CRITICAL] الدخول يصدر `sid` وصفّاً حيّاً موعده `exp` التوكن نفسه (٩٠ يوماً للزبون)', async () => {
    const { token, userId } = await registerAndLogin();
    const claims = decode(token);
    expect(claims.sid).toMatch(/^[0-9a-f-]{36}$/);
    expect(claims.exp! - claims.iat!).toBe(CUSTOMER_SESSION_TTL_SECONDS);
    const row = await sessionRow(claims.sid!);
    expect(row).toMatchObject({ user_id: userId, revoked_at: null, revoked_reason: null, legacy_token_sha256: null });
    expect(row!.expires_at.getTime()).toBe(claims.exp! * 1000);
  });

  it('[SECURITY] المسؤول: جلسةٌ لها `sid` وسبعة أيام ثابتة — والتجديد ما يزال مرفوضاً', async () => {
    const admin = await createAdminUser();
    const claims = decode(admin);
    expect(claims.sid).toBeTruthy();
    expect(claims.exp! - claims.iat!).toBe(ADMIN_SESSION_TTL_SECONDS);
    const res = await renew(agedWithSid(admin, 2 * DAY, ADMIN_SESSION_TTL_SECONDS)).expect(403);
    expect(res.body.error.code).toBe('SESSION_RENEWAL_CUSTOMERS_ONLY');
    expect((await sessionRow(claims.sid!))!.last_renewed_at).toBeNull();
  });

  it('دخولان للحساب نفسه = جلستان مستقلّتان', async () => {
    const { token: a, phone } = await registerAndLogin();
    const b = (await login(phone)).body.data.token as string;
    expect(decode(a).sid).not.toBe(decode(b).sid);
  });
});

describe('الخروج يُنهي جلسة هذا الجهاز وحده', () => {
  it('[CRITICAL] خروج الجهاز (أ) يرفض توكنه، والجهاز (ب) يعمل — ونسخة التوكن كما هي', async () => {
    const { token: a, phone, userId } = await registerAndLogin();
    const b = (await login(phone)).body.data.token as string;
    const versionBefore = await tokenVersion(userId);

    const res = await logout(a).expect(200);
    expect(res.body.data).toEqual({ loggedOut: true, revoked: true });

    const rejected = await me(a).expect(401);
    expect(rejected.body.error.code).toBe('SESSION_REVOKED');
    await me(b).expect(200);
    expect(await tokenVersion(userId)).toBe(versionBefore);
    expect(await sessionRow(decode(a).sid!)).toMatchObject({ revoked_reason: 'logout' });
    expect((await sessionRow(decode(b).sid!))!.revoked_at).toBeNull();
  });

  it('[CRITICAL] الخروج المكرَّر: ٢٠٠ و`revoked: false` — بلا كتابة ولا خطأ يراه العميل', async () => {
    const { token } = await registerAndLogin();
    await logout(token).expect(200);
    const firstRevokedAt = (await sessionRow(decode(token).sid!))!.revoked_at;

    const again = await logout(token).expect(200);
    expect(again.body.data).toEqual({ loggedOut: true, revoked: false });
    expect((await sessionRow(decode(token).sid!))!.revoked_at).toEqual(firstRevokedAt);
  });

  it('[SECURITY] توكنٌ بلا ترويسة أو بتوقيعٍ آخر: ٤٠١ UNAUTHORIZED — لا شيء يُبطَل', async () => {
    const { token } = await registerAndLogin();
    const none = await logout().expect(401);
    expect(none.body.error.code).toBe('UNAUTHORIZED');

    const forged = jwt.sign({ ...decode(token) }, 'not-the-server-secret-but-long-enough-for-hs256');
    const res = await logout(forged).expect(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    await me(token).expect(200);
  });

  it('[SECURITY] توكنٌ منتهٍ: ٢٠٠ `revoked: false` — ولا يُنهي جلسةً جُدِّدت على الجهاز نفسه', async () => {
    const { token } = await registerAndLogin();
    const { sub, role, phone, tv, sid } = decode(token);
    const expired = jwt.sign({ sub, role, phone, tv, sid, iat: now() - 100 * DAY, exp: now() - 10 * DAY }, config.jwtSecret);

    const res = await logout(expired).expect(200);
    expect(res.body.data).toEqual({ loggedOut: true, revoked: false });
    await me(token).expect(200);
    expect((await sessionRow(sid!))!.revoked_at).toBeNull();

    // والمنتهي مرفوضٌ في كل مكانٍ آخر كما كان.
    expect((await me(expired).expect(401)).body.error.code).toBe('UNAUTHORIZED');
    expect((await renew(expired).expect(401)).body.error.code).toBe('UNAUTHORIZED');
  });

  it('الخروج لا يمسّ كلمة المرور: الدخول من جديد يفتح جلسةً جديدة', async () => {
    const { token, phone } = await registerAndLogin();
    await logout(token).expect(200);
    const fresh = (await login(phone)).body.data.token as string;
    expect(decode(fresh).sid).not.toBe(decode(token).sid);
    await me(fresh).expect(200);
  });

  it('[SECURITY] حسابٌ موقوف: الخروج ٢٠٠ ويُبطل الجلسة — ولا يعيد التفعيلُ إحياءَها', async () => {
    const admin = await createAdminUser();
    const { token, userId } = await registerAndLogin();
    await api.patch(`/api/admin/users/${userId}/active`).set(bearer(admin)).send({ isActive: false }).expect(200);
    expect((await logout(token).expect(200)).body.data.revoked).toBe(true);
    await api.patch(`/api/admin/users/${userId}/active`).set(bearer(admin)).send({ isActive: true }).expect(200);
    // النسخة ارتفعت بالإيقاف أصلاً — والجلسة مُبطلة فوق ذلك.
    await me(token).expect(401);
  });

  it('[SECURITY] المسار العام يخدم توكن جلسةٍ خرجت زائراً — لا ٤٠١', async () => {
    const { token } = await registerAndLogin();
    await logout(token).expect(200);
    await api.get('/api/catalog/products').set(bearer(token)).expect(200);
  });
});

describe('التجديد لا يُحيي جلسةً خرجت', () => {
  it('[CRITICAL] تجديد جلسةٍ خرجت: ٤٠١ SESSION_REVOKED، ولا صفّ يتمدّد', async () => {
    const { token } = await registerAndLogin();
    const aged = agedWithSid(token, 2 * DAY);
    await logout(token).expect(200);
    const before = await sessionRow(decode(token).sid!);

    const res = await renew(aged).expect(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
    expect(await sessionRow(decode(token).sid!)).toEqual(before);
  });

  it('[CRITICAL] التجديد يمدّ الصفّ نفسه بالمعرّف نفسه — وخروجٌ بعده يُسقط القديم والمجدَّد معاً', async () => {
    const { token } = await registerAndLogin();
    const aged = agedWithSid(token, 2 * DAY);
    const res = await renew(aged).expect(200);
    const renewed = res.body.data.token as string;
    expect(decode(renewed).sid).toBe(decode(token).sid);
    const row = await sessionRow(decode(token).sid!);
    expect(row!.expires_at.getTime()).toBe(decode(renewed).exp! * 1000);
    expect(row!.last_renewed_at).not.toBeNull();

    await logout(renewed).expect(200);
    for (const t of [token, aged, renewed]) {
      expect((await me(t).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    }
  });

  it('[CONCURRENCY] خروجٌ يمسك الصفّ قبل التجديد: التجديد ينتظره ثم يُرفض — حتمياً', async () => {
    const { token, userId } = await registerAndLogin();
    const aged = agedWithSid(token, 2 * DAY);
    const sid = decode(token).sid!;

    const held = await heldTransaction();
    expect(await authSessionRepo.revoke(held.client as unknown as pg.PoolClient, { id: sid, userId })).toBe(true);
    // مصادقة التجديد تقرأ الصفّ حيّاً (الخروج لم يلتزم)، ثم يقف `UPDATE` التمديد على القفل.
    const pending = renew(aged).then((r) => r);
    await waitForLockWaiter('UPDATE auth_sessions');
    await held.commit();

    const res = await pending;
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
    expect((await sessionRow(sid))!.last_renewed_at).toBeNull();
  });

  it('[CONCURRENCY] تجديدٌ يمسك الصفّ قبل الخروج: الخروج ينتظره ثم يُبطل — والتوكن المجدَّد يسقط', async () => {
    const { token, userId } = await registerAndLogin();
    const sid = decode(token).sid!;
    const extendedTo = new Date((now() + CUSTOMER_SESSION_TTL_SECONDS) * 1000);

    const held = await heldTransaction();
    expect(
      await authSessionRepo.extend(held.client as unknown as pg.PoolClient, { id: sid, userId, expiresAt: extendedTo }),
    ).toBe(true);
    const pending = logout(token).then((r) => r);
    await waitForLockWaiter('UPDATE auth_sessions');
    await held.commit();

    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ loggedOut: true, revoked: true });
    const row = await sessionRow(sid);
    expect(row!.revoked_reason).toBe('logout');
    expect(row!.expires_at.getTime()).toBe(extendedTo.getTime());
    // أي توكنٍ لهذه الجلسة — ومنها ما كان التجديد سيصدره — مرفوض.
    expect((await me(agedWithSid(token, 13 * 60 * 60)).expect(401)).body.error.code).toBe('SESSION_REVOKED');
  });

  it('[CONCURRENCY] خروجان متزامنان بالتوكن نفسه: كلاهما ٢٠٠، وواحدٌ فقط `revoked: true`', async () => {
    const { token } = await registerAndLogin();
    const results = await Promise.all([logout(token).then((r) => r), logout(token).then((r) => r)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results.map((r) => r.body.data.revoked).sort()).toEqual([false, true]);
  });
});

describe('صفٌّ غائب = جلسةٌ مُبطلة (fail closed)', () => {
  it('[CRITICAL] توكنٌ له `sid` بلا صفّ: SESSION_REVOKED على المحمي، وزائرٌ على العام، ولا تجديد', async () => {
    const { token } = await registerAndLogin();
    const aged = agedWithSid(token, 2 * DAY);
    await db.query('DELETE FROM auth_sessions WHERE id = $1', [decode(token).sid]);

    expect((await me(token).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    expect((await renew(aged).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    await api.get('/api/catalog/products').set(bearer(token)).expect(200);
    // والخروج بلا صفّ لا يخترع صفّاً ولا يفشل.
    expect((await logout(token).expect(200)).body.data).toEqual({ loggedOut: true, revoked: false });
    expect(await sessionRow(decode(token).sid!)).toBeUndefined();
  });

  it('[SECURITY] `sid` مشوَّه في توكنٍ صحيح التوقيع: ٤٠١ UNAUTHORIZED', async () => {
    const { token } = await registerAndLogin();
    const bad = jwt.sign({ ...decode(token), sid: 'not-a-uuid' }, config.jwtSecret);
    expect((await me(bad).expect(401)).body.error.code).toBe('UNAUTHORIZED');
    expect((await logout(bad).expect(401)).body.error.code).toBe('UNAUTHORIZED');
  });

  it('[SECURITY] `sid` جلسةٍ لحسابٍ آخر لا يُقبل ولا يُبطل جلسة صاحبها', async () => {
    const victim = await registerAndLogin();
    const other = await registerAndLogin();
    const crossed = jwt.sign({ ...decode(other.token), sid: decode(victim.token).sid }, config.jwtSecret);
    expect((await me(crossed).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    expect((await logout(crossed).expect(200)).body.data.revoked).toBe(false);
    await me(victim.token).expect(200);
  });
});

describe('التوافق مع التوكنات القديمة (بلا `sid`)', () => {
  it('[CRITICAL] توكنٌ صدر قبل الهجرة يعمل كما كان — بلا صفّ يُنشأ لمجرّد استعماله', async () => {
    const { token } = await registerAndLogin();
    const legacy = legacyToken(token);
    await me(legacy).expect(200);
    const { rows } = await db.query('SELECT 1 FROM auth_sessions WHERE legacy_token_sha256 = $1', [tokenSha256(legacy)]);
    expect(rows).toHaveLength(0);
  });

  it('[CRITICAL] خروج التوكن القديم يُبطله وحده حتى `exp` الموثَّق — والتوكنات الأخرى تعمل', async () => {
    const { token } = await registerAndLogin();
    const legacyA = legacyToken(token, 3 * DAY);
    const legacyB = legacyToken(token, 4 * DAY);

    expect((await logout(legacyA).expect(200)).body.data).toEqual({ loggedOut: true, revoked: true });
    expect((await me(legacyA).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    await me(legacyB).expect(200);
    await me(token).expect(200);

    const { rows } = await db.query<{ expires_at: Date; revoked_reason: string }>(
      'SELECT expires_at, revoked_reason FROM auth_sessions WHERE legacy_token_sha256 = $1',
      [tokenSha256(legacyA)],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.expires_at.getTime()).toBe(decode(legacyA).exp! * 1000);
    expect(rows[0]!.revoked_reason).toBe('logout');
  });

  it('[CRITICAL] خروج التوكن القديم مكرَّراً ومتزامناً: صفٌّ واحد، كلها ٢٠٠، و`revoked: true` مرةً واحدة', async () => {
    const { token } = await registerAndLogin();
    const legacy = legacyToken(token);
    const results = await Promise.all([1, 2, 3].map(() => logout(legacy).then((r) => r)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results.filter((r) => r.body.data.revoked === true)).toHaveLength(1);
    const again = await logout(legacy).expect(200);
    expect(again.body.data.revoked).toBe(false);
    const { rows } = await db.query('SELECT id FROM auth_sessions WHERE legacy_token_sha256 = $1', [tokenSha256(legacy)]);
    expect(rows).toHaveLength(1);
  });

  it('[CRITICAL] تجديد التوكن القديم يمنحه `sid` — وخروجٌ بالمجدَّد يُسقط القديم أيضاً', async () => {
    const { token } = await registerAndLogin();
    const legacy = legacyToken(token);
    const res = await renew(legacy).expect(200);
    const renewed = res.body.data.token as string;
    const sid = decode(renewed).sid!;
    expect((await sessionRow(sid))!.legacy_token_sha256).toEqual(tokenSha256(legacy));

    // تجديدٌ ثانٍ للقديم نفسه (ردٌّ ضاع) يعود إلى الجلسة نفسها لا جلسةٍ جديدة.
    const second = await renew(legacy).expect(200);
    expect(decode(second.body.data.token).sid).toBe(sid);

    await logout(renewed).expect(200);
    expect((await me(legacy).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    expect((await renew(legacy).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    await me(token).expect(200);
  });

  it('[CRITICAL] خروجٌ بالتوكن القديم بعد تجديده يُسقط الجلسة المجدَّدة كلها', async () => {
    const { token } = await registerAndLogin();
    const legacy = legacyToken(token);
    const renewed = (await renew(legacy).expect(200)).body.data.token as string;
    expect((await logout(legacy).expect(200)).body.data.revoked).toBe(true);
    expect((await me(renewed).expect(401)).body.error.code).toBe('SESSION_REVOKED');
  });

  it('[CRITICAL] توكنٌ قديم خرج لا يُجدَّد — لا يُحييه التجديد', async () => {
    const { token } = await registerAndLogin();
    const legacy = legacyToken(token);
    await logout(legacy).expect(200);
    expect((await renew(legacy).expect(401)).body.error.code).toBe('SESSION_REVOKED');
  });

  it('توكن مسؤولٍ قديم (سبعة أيام) يعمل، وخروجه يُبطله وحده', async () => {
    const admin = await createAdminUser();
    const legacy = legacyToken(admin, DAY, ADMIN_SESSION_TTL_SECONDS);
    await api.get('/api/admin/stats').set(bearer(legacy)).expect(200);
    await logout(legacy).expect(200);
    expect((await api.get('/api/admin/stats').set(bearer(legacy)).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    await api.get('/api/admin/stats').set(bearer(admin)).expect(200);
  });
});

describe('سلوك نسخة التوكن كما هو', () => {
  it('[CRITICAL] تغيير كلمة المرور: الأجهزة الأخرى تسقط، وهذا الجهاز يبقى في جلسته نفسها', async () => {
    const { token: a, phone, userId } = await registerAndLogin();
    const b = (await login(phone)).body.data.token as string;
    const versionBefore = await tokenVersion(userId);

    const res = await api
      .patch('/api/auth/me/password')
      .set(bearer(a))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'calm-harbor-5521' })
      .expect(200);
    const next = res.body.data.token as string;
    expect(await tokenVersion(userId)).toBe(versionBefore + 1);
    expect(decode(next).sid).toBe(decode(a).sid);
    await me(next).expect(200);
    expect((await me(a).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    expect((await me(b).expect(401)).body.error.code).toBe('SESSION_REVOKED');
    // وخروجه بعدها يُبطل جلسته وحدها، بلا رفعٍ آخر للنسخة.
    await logout(next).expect(200);
    expect(await tokenVersion(userId)).toBe(versionBefore + 1);
  });

  it('[SECURITY] جلسةٌ خرجت لا تغيّر كلمة المرور', async () => {
    const { token } = await registerAndLogin();
    await logout(token).expect(200);
    await api
      .patch('/api/auth/me/password')
      .set(bearer(token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'calm-harbor-5521' })
      .expect(401);
  });
});

describe('أجهزة الإشعار مربوطة بجلستها', () => {
  let seq = 0;
  const deviceToken = (label: string) => `sess-rev-${label}-${Date.now()}-${seq++}`.padEnd(48, 'x');

  async function customerDevice(token: string) {
    const { rows } = await db.query<{ is_active: boolean; session_id: string | null }>(
      'SELECT is_active, session_id FROM device_tokens WHERE token = $1',
      [token],
    );
    return rows[0];
  }
  async function adminDevice(token: string) {
    const { rows } = await db.query<{ is_active: boolean; session_id: string | null }>(
      'SELECT is_active, session_id FROM admin_push_devices WHERE token = $1',
      [token],
    );
    return rows[0];
  }

  afterAll(async () => {
    await db.query("DELETE FROM device_tokens WHERE token LIKE 'sess-rev-%'");
    await db.query("DELETE FROM admin_push_devices WHERE token LIKE 'sess-rev-%'");
  });

  it('[CRITICAL] زبون: خروج (أ) يعطّل جهاز (أ) وحده — جهاز (ب) وجهازُ توكنٍ قديم يبقيان', async () => {
    const { token: a, phone } = await registerAndLogin();
    const b = (await login(phone)).body.data.token as string;
    const legacy = legacyToken(a);
    const [da, db_, dl] = [deviceToken('a'), deviceToken('b'), deviceToken('legacy')];
    await api.post('/api/devices').set(bearer(a)).send({ token: da, platform: 'android' }).expect(200);
    await api.post('/api/devices').set(bearer(b)).send({ token: db_, platform: 'android' }).expect(200);
    await api.post('/api/devices').set(bearer(legacy)).send({ token: dl, platform: 'android' }).expect(200);
    expect(await customerDevice(da)).toEqual({ is_active: true, session_id: decode(a).sid });
    expect(await customerDevice(dl)).toEqual({ is_active: true, session_id: null });

    await logout(a).expect(200);
    expect((await customerDevice(da))!.is_active).toBe(false);
    expect((await customerDevice(db_))!.is_active).toBe(true);
    expect((await customerDevice(dl))!.is_active).toBe(true);
  });

  it('[SECURITY] زبون: جهازٌ أعادت جلسةٌ أخرى تسجيله ينتقل إليها — خروج الأولى لا يعطّله', async () => {
    const { token: a, phone } = await registerAndLogin();
    const b = (await login(phone)).body.data.token as string;
    const shared = deviceToken('moved');
    await api.post('/api/devices').set(bearer(a)).send({ token: shared, platform: 'android' }).expect(200);
    await api.post('/api/devices').set(bearer(b)).send({ token: shared, platform: 'android' }).expect(200);
    expect((await customerDevice(shared))!.session_id).toBe(decode(b).sid);

    await logout(a).expect(200);
    expect((await customerDevice(shared))!.is_active).toBe(true);
  });

  it('[CONCURRENCY] زبون: تسجيل جهازٍ يلحق خروجاً لم يلتزم — ينتظره ثم يُرفض', async () => {
    const { token, userId } = await registerAndLogin();
    const device = deviceToken('race');
    const held = await heldTransaction();
    await authSessionRepo.revoke(held.client as unknown as pg.PoolClient, { id: decode(token).sid!, userId });
    const pending = api.post('/api/devices').set(bearer(token)).send({ token: device, platform: 'android' }).then((r) => r);
    await waitForLockWaiter('SELECT revoked_at FROM auth_sessions');
    await held.commit();
    const res = await pending;
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
    expect(await customerDevice(device)).toBeUndefined();
  });

  it('[CRITICAL] مسؤول: خروج متصفّح (أ) يعطّل أجهزته وحدها — متصفّح (ب) يستقبل', async () => {
    const a = await createAdminUser();
    const b = await createAdminUser();
    const [da, db_] = [deviceToken('admin-a'), deviceToken('admin-b')];
    await api.post('/api/admin/devices').set(bearer(a)).send({ token: da, platform: 'web' }).expect(200);
    await api.post('/api/admin/devices').set(bearer(b)).send({ token: db_, platform: 'web' }).expect(200);
    expect((await adminDevice(da))!.session_id).toBe(decode(a).sid);

    await logout(a).expect(200);
    expect((await adminDevice(da))!.is_active).toBe(false);
    expect(await adminDevice(db_)).toEqual({ is_active: true, session_id: decode(b).sid });
    await api.get('/api/admin/stats').set(bearer(b)).expect(200);
  });
});

describe('تنظيف الصفوف المنتهية', () => {
  it('يحذف ما انتهى منذ أكثر من مهلة الاحتفاظ وحده', async () => {
    const { userId } = await registerAndLogin();
    const oldId = crypto.randomUUID();
    const recentId = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions (id, user_id, expires_at, revoked_at, revoked_reason) VALUES
         ($1, $3, now() - make_interval(days => $4 + 1), now(), 'logout'),
         ($2, $3, now() - make_interval(days => $4 - 1), now(), 'logout')`,
      [oldId, recentId, userId, SESSION_ROW_RETENTION_DAYS],
    );
    await authSessionRepo.prune(db);
    expect(await sessionRow(oldId)).toBeUndefined();
    expect(await sessionRow(recentId)).toBeDefined();
  });
});
