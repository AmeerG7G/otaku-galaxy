import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/database/pool.js';
import {
  LOGIN_BACKOFF_MAX_SECONDS,
  LOGIN_FREE_ATTEMPTS,
  backoffSecondsAfter,
} from '../src/domain/loginThrottle.js';
import { loginThrottleRepo } from '../src/repositories/loginThrottleRepo.js';
import { api, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * حدّ محاولات الدخول لكل رقم عبر كل العناوين (097).
 *
 * حدّ المعدّل في الذاكرة معطَّلٌ في الاختبارات (`skipRateLimit`)، فكل ما يظهر
 * هنا هو حدّ القاعدة وحده — وهو المقصود: لا يعتمد على عنوان ولا على ذاكرة عملية.
 */
const ips = Array.from({ length: 40 }, (_, i) => `203.0.113.${i + 1}`);
const login = (phone: string, password: string, ip: string, client = api) =>
  client.post('/api/auth/login').set('X-Forwarded-For', ip).send({ phone, password });

function randomUnregisteredPhone() {
  return `077${Math.floor(10000000 + Math.random() * 89999999)}`;
}

async function unlock(phoneE164: string) {
  await db.query(`UPDATE login_throttle SET locked_until = now() - interval '1 second' WHERE phone_key = $1`, [
    phoneE164,
  ]);
}

describe('[SECURITY] حدّ محاولات الدخول لكل رقم', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await db.query(`DELETE FROM login_throttle WHERE phone_key LIKE '+96477%'`);
    await purgeTestUsers();
  });

  it('سلّم الانتظار: خمسٌ حرّة، ثم ٣٠ ثانية تتضاعف حتى ١٥ دقيقة ولا تتجاوزها', () => {
    for (let n = 1; n <= LOGIN_FREE_ATTEMPTS; n++) expect(backoffSecondsAfter(n)).toBe(0);
    expect(backoffSecondsAfter(6)).toBe(30);
    expect(backoffSecondsAfter(7)).toBe(60);
    expect(backoffSecondsAfter(10)).toBe(480);
    expect(backoffSecondsAfter(11)).toBe(LOGIN_BACKOFF_MAX_SECONDS);
    expect(backoffSecondsAfter(10_000)).toBe(LOGIN_BACKOFF_MAX_SECONDS);
  });

  it('[CRITICAL] عناوين كثيرة على رقمٍ واحد: السادسة تفرض انتظاراً، والسابعة تُرفض بـ429 مع Retry-After', async () => {
    const { phone, password } = await registerAndLogin();
    for (let i = 0; i < LOGIN_FREE_ATTEMPTS + 1; i++) {
      await login(phone, 'wrong-guess-000', ips[i]!).expect(401);
    }
    const blocked = await login(phone, 'wrong-guess-000', ips[20]!);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('LOGIN_RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.body.error.retryAfterSeconds).toBe(Number(blocked.headers['retry-after']));

    // كلمة المرور الصحيحة أثناء الانتظار تُرفض أيضاً — وإلا صار الانتظار بلا معنى.
    await login(phone, password, ips[21]!).expect(429);
  });

  it('[CRITICAL] الانتظار لا يُمدَّد بالمحاولات المرفوضة — لا قفل دائم لصاحب الرقم', async () => {
    const { phone } = await registerAndLogin();
    for (let i = 0; i < LOGIN_FREE_ATTEMPTS + 1; i++) await login(phone, 'wrong-guess-000', ips[i]!).expect(401);
    const before = await db.query<{ attempts: number; locked_until: Date }>(
      'SELECT attempts, locked_until FROM login_throttle WHERE phone_key = $1',
      [phone],
    );
    for (let i = 0; i < 10; i++) await login(phone, 'wrong-guess-000', ips[i]!).expect(429);
    const after = await db.query<{ attempts: number; locked_until: Date }>(
      'SELECT attempts, locked_until FROM login_throttle WHERE phone_key = $1',
      [phone],
    );
    expect(after.rows[0]!.attempts).toBe(before.rows[0]!.attempts);
    expect(after.rows[0]!.locked_until.getTime()).toBe(before.rows[0]!.locked_until.getTime());
  });

  it('[CRITICAL] بعد انقضاء الانتظار يدخل صاحب الكلمة الصحيحة، ويُمحى العدّاد', async () => {
    const { phone, password } = await registerAndLogin();
    for (let i = 0; i < LOGIN_FREE_ATTEMPTS + 1; i++) await login(phone, 'wrong-guess-000', ips[i]!).expect(401);
    await login(phone, password, ips[30]!).expect(429);
    await unlock(phone);
    await login(phone, password, ips[31]!).expect(200);
    const { rowCount } = await db.query('SELECT 1 FROM login_throttle WHERE phone_key = $1', [phone]);
    expect(rowCount).toBe(0);
  });

  it('[CRITICAL] الحدّ في القاعدة: نسخةٌ جديدة من الخادم (إعادة تشغيل) ترى الانتظار نفسه', async () => {
    const { phone, password } = await registerAndLogin();
    for (let i = 0; i < LOGIN_FREE_ATTEMPTS + 1; i++) await login(phone, 'wrong-guess-000', ips[i]!).expect(401);
    const restarted = request(createApp());
    await login(phone, password, ips[5]!, restarted).expect(429);
  });

  it('[CRITICAL] دفعةٌ متوازية من ٢٠ تخميناً لا تعبر السقف: ستٌّ تُفحص والباقي 429', async () => {
    const { phone } = await registerAndLogin();
    const results = await Promise.all(
      ips.slice(0, 20).map((ip) => login(phone, 'wrong-guess-000', ip).then((res) => res.status)),
    );
    expect(results.filter((s) => s === 401)).toHaveLength(LOGIN_FREE_ATTEMPTS + 1);
    expect(results.filter((s) => s === 429)).toHaveLength(20 - (LOGIN_FREE_ATTEMPTS + 1));
  });

  it('[SECURITY] الرقم غير المسجَّل يُحدّ بالتسلسل نفسه تماماً — لا تعداد بالحدّ', async () => {
    const { phone } = await registerAndLogin();
    const unknown = randomUnregisteredPhone();
    const known: number[] = [];
    const ghost: number[] = [];
    for (let i = 0; i < LOGIN_FREE_ATTEMPTS + 3; i++) {
      known.push((await login(phone, 'wrong-guess-000', ips[i]!)).status);
      ghost.push((await login(unknown, 'wrong-guess-000', ips[i]!)).status);
    }
    expect(ghost).toEqual(known);
  });

  it('[SECURITY] الرقم غير المسجَّل يدفع كلفة bcrypt نفسها، والرسالة واحدة', async () => {
    const { phone } = await registerAndLogin();
    const compare = vi.spyOn(bcrypt, 'compare');
    const wrong = await login(phone, 'wrong-guess-111', ips[0]!).expect(401);
    expect(compare).toHaveBeenCalledTimes(1);
    compare.mockClear();
    const ghost = await login(randomUnregisteredPhone(), 'wrong-guess-111', ips[0]!).expect(401);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(ghost.body.message).toBe(wrong.body.message);
    expect(ghost.body.error).toEqual(wrong.body.error);
  });

  it('[CRITICAL] كلمة مرورٍ قديمة قصيرة (قبل سياسة STEP 84) تدخل كما كانت', async () => {
    const { phone, userId } = await registerAndLogin();
    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await bcrypt.hash('abc123', 4)]);
    await login(phone, 'abc123', ips[0]!).expect(200);
  });

  it('العدّاد يُنسى بعد ٢٤ ساعة بلا محاولة، والتنظيف يحذف المنسيّ وحده', async () => {
    const { phone } = await registerAndLogin();
    for (let i = 0; i < LOGIN_FREE_ATTEMPTS; i++) await login(phone, 'wrong-guess-000', ips[i]!).expect(401);
    await db.query(
      `UPDATE login_throttle SET last_attempt_at = now() - interval '25 hours' WHERE phone_key = $1`,
      [phone],
    );
    // المحاولة التالية تبدأ من واحد — لا انتظار يُفرض بعدها.
    await login(phone, 'wrong-guess-000', ips[0]!).expect(401);
    await login(phone, 'wrong-guess-000', ips[1]!).expect(401);

    const stale = randomUnregisteredPhone().replace(/^0/, '+964');
    await db.query(
      `INSERT INTO login_throttle (phone_key, attempts, last_attempt_at) VALUES ($1, 3, now() - interval '3 days')`,
      [stale],
    );
    expect(await loginThrottleRepo.purgeStale(db)).toBeGreaterThanOrEqual(1);
    const { rowCount } = await db.query('SELECT 1 FROM login_throttle WHERE phone_key = $1', [phone]);
    expect(rowCount).toBe(1);
  });
});
