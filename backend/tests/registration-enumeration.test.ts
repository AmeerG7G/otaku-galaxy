import bcrypt from 'bcryptjs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '../src/database/pool.js';
import { api, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * التسجيل لا يكشف أيّ الأرقام لها حساب (2026-11-20).
 *
 * الرقم المفعَّل كان يردّ 409 `PHONE_TAKEN`، فيصير التسجيل أداةَ تعدادٍ لأرقام
 * الزبائن. الآن الردّ مطابقٌ لطلبٍ جديد: 202، الرسالة نفسها، الشكل نفسه —
 * ولا يُكتب شيء ولا تُنبَّه الإدارة.
 */
function freshPhone() {
  return `077${Math.floor(10000000 + Math.random() * 89999999)}`;
}

const register = (phone: string, password = 'lunar-meadow-482') =>
  api.post('/api/auth/register').send({ username: 'زائر', phone, password, gender: 'male' });

function shape(body: Record<string, unknown>): unknown {
  if (Array.isArray(body)) return body.map((v) => shape(v as Record<string, unknown>));
  if (body && typeof body === 'object') {
    return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, typeof v === 'object' && v ? shape(v as Record<string, unknown>) : typeof v]));
  }
  return typeof body;
}

describe('[SECURITY] التسجيل بلا تعداد', () => {
  afterAll(async () => {
    await purgeTestUsers();
  });

  it('[CRITICAL] رقمٌ مفعَّل ورقمٌ جديد: الحالة والرسالة وشكل الردّ متطابقة', async () => {
    const { phone } = await registerAndLogin();
    const taken = await register(phone);
    const fresh = await register(freshPhone());

    expect(taken.status).toBe(202);
    expect(fresh.status).toBe(202);
    expect(taken.body.message).toBe(fresh.body.message);
    expect(shape(taken.body)).toEqual(shape(fresh.body));
    expect(taken.body.data.request.status).toBe('pending');
    expect(taken.body.data.user).toBeUndefined();
    expect(fresh.body.data.user).toBeUndefined();
  });

  it('[CRITICAL] رقمٌ مفعَّل: لا طلب يُنشأ، ولا كلمة مرور تُكتب، ولا تنبيه للإدارة', async () => {
    const { phone, password, userId } = await registerAndLogin();
    const countRequests = () =>
      db.query<{ n: string }>('SELECT count(*)::text AS n FROM account_requests WHERE submitted_phone = $1', [phone]);
    const before = await countRequests();
    const hash = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [userId]);

    await api
      .post('/api/auth/register')
      .send({ username: 'منتحل-تعداد', phone, password: 'intruder-pass-42', gender: 'male' })
      .expect(202);

    const after = await countRequests();
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
    const unchanged = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [userId]);
    expect(unchanged.rows[0]!.password_hash).toBe(hash.rows[0]!.password_hash);
    await api.post('/api/auth/login').send({ phone, password }).expect(200);
    await api.post('/api/auth/login').send({ phone, password: 'intruder-pass-42' }).expect(401);
  });

  it('[SECURITY] كل مسارات التسجيل تدفع كلفة bcrypt واحدة (جديد، مأخوذ، استئناف معلَّق)', async () => {
    const { phone } = await registerAndLogin();
    const pendingPhone = freshPhone();
    await register(pendingPhone).expect(202);

    const hash = vi.spyOn(bcrypt, 'hash');
    const compare = vi.spyOn(bcrypt, 'compare');
    const cost = () => hash.mock.calls.length + compare.mock.calls.length;
    try {
      await register(freshPhone()).expect(202);
      expect(cost()).toBe(1);
      hash.mockClear();
      compare.mockClear();
      await register(phone).expect(202);
      expect(cost()).toBe(1);
      hash.mockClear();
      compare.mockClear();
      await register(pendingPhone).expect(202);
      expect(cost()).toBe(1);
    } finally {
      hash.mockRestore();
      compare.mockRestore();
    }
  });
});
