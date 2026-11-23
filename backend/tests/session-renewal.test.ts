import jwt from 'jsonwebtoken';
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../src/config/index.js';
import { db } from '../src/database/pool.js';
import {
  ADMIN_SESSION_TTL_SECONDS,
  CUSTOMER_SESSION_TTL_SECONDS,
  RENEW_MIN_TOKEN_AGE_SECONDS,
} from '../src/domain/session.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin } from './helpers.js';

/**
 * جلسة الزبون المنزلقة — ٩٠ يوماً بلا نشاط، بلا سقفٍ مطلق (2026-11-20).
 *
 * التوكنات «القديمة» هنا تُوقَّع بالسرّ نفسه مع `iat` في الماضي: هكذا يبدو
 * توكنٌ صدر قبل أيام حين يعود صاحبه، دون انتظار أيامٍ حقيقية.
 */
const DAY = 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);

function decode(token: string) {
  return jwt.decode(token) as jwt.JwtPayload & { tv: number; sub: string; role: string };
}

/** توكنٌ صدر قبل [ageSeconds] لصاحب [source] — نسخة التوكن نفسها. */
function agedToken(source: string, ageSeconds: number, ttlSeconds = CUSTOMER_SESSION_TTL_SECONDS) {
  const { sub, role, phone, tv } = decode(source) as jwt.JwtPayload & { phone: string; tv: number };
  const iat = now() - ageSeconds;
  return jwt.sign({ sub, role, phone, tv, iat }, config.jwtSecret, { expiresIn: ttlSeconds });
}

const renew = (token: string) => api.post('/api/auth/session/renew').set('Authorization', `Bearer ${token}`);

describe('جلسة الزبون المنزلقة (٩٠ يوماً)', () => {
  afterAll(async () => {
    await purgeTestUsers();
  });

  it('[CRITICAL] توكن الزبون عند الدخول يصلح ٩٠ يوماً — لا سبعة', async () => {
    const { token } = await registerAndLogin();
    const { iat, exp } = decode(token);
    expect(exp! - iat!).toBe(CUSTOMER_SESSION_TTL_SECONDS);
  });

  it('[SECURITY] توكن المسؤول يبقى سبعة أيام، ولا يُجدَّد', async () => {
    const adminToken = await createAdminUser();
    const { iat, exp } = decode(adminToken);
    expect(exp! - iat!).toBe(ADMIN_SESSION_TTL_SECONDS);

    const res = await renew(agedToken(adminToken, 2 * DAY, ADMIN_SESSION_TTL_SECONDS));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SESSION_RENEWAL_CUSTOMERS_ONLY');
  });

  it('توكنٌ أحدث من حدّ التجديد لا يُعاد توقيعه — بلا توكن جديد', async () => {
    const { token } = await registerAndLogin();
    const res = await renew(token).expect(200);
    expect(res.body.data.renewed).toBe(false);
    expect(res.body.data.token).toBeUndefined();
    expect(new Date(res.body.data.expiresAt).getTime()).toBe(decode(token).exp! * 1000);
  });

  it('[CRITICAL] نشاطٌ بعد يومين يبدأ نافذة ٩٠ يوماً جديدة بالنسخة نفسها', async () => {
    const { token, userId } = await registerAndLogin();
    const old = agedToken(token, 2 * DAY);
    const res = await renew(old).expect(200);
    expect(res.body.data.renewed).toBe(true);

    const fresh = res.body.data.token as string;
    const claims = decode(fresh);
    expect(claims.sub).toBe(userId);
    expect(claims.tv).toBe(decode(token).tv);
    expect(claims.exp! - now()).toBeGreaterThan(CUSTOMER_SESSION_TTL_SECONDS - 60);
    expect(new Date(res.body.data.expiresAt).getTime()).toBe(claims.exp! * 1000);
    await api.get('/api/auth/me').set('Authorization', `Bearer ${fresh}`).expect(200);
  });

  it('[CRITICAL] لا سقف مطلق: توكنٌ في يومه التاسع والثمانين يُجدَّد ٩٠ يوماً كاملة', async () => {
    const { token } = await registerAndLogin();
    const res = await renew(agedToken(token, 89 * DAY)).expect(200);
    expect(res.body.data.renewed).toBe(true);
    expect(decode(res.body.data.token).exp! - now()).toBeGreaterThan(CUSTOMER_SESSION_TTL_SECONDS - 60);
  });

  it('[CRITICAL] غيابٌ ٩٠ يوماً: التوكن منتهٍ، والتجديد مرفوض بـ401', async () => {
    const { token } = await registerAndLogin();
    const expired = agedToken(token, CUSTOMER_SESSION_TTL_SECONDS + 60);
    const res = await renew(expired);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    await api.get('/api/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);
  });

  it('[SECURITY] تغيير كلمة المرور يُبطل الجلسة القديمة وتجديدها معاً', async () => {
    const { token, password } = await registerAndLogin();
    const old = agedToken(token, 2 * DAY);
    await api
      .patch('/api/auth/me/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: password, newPassword: 'amber-harbor-528' })
      .expect(200);
    const res = await renew(old);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
  });

  it('[SECURITY] إعادة تعيين كلمة المرور من اللوحة تُبطل التجديد', async () => {
    const { token, userId } = await registerAndLogin();
    const adminToken = await createAdminUser();
    await api
      .patch(`/api/admin/customers/${userId}/password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ newPassword: 'velvet-canyon-914' })
      .expect(200);
    const res = await renew(agedToken(token, 2 * DAY));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
  });

  it('[SECURITY] حسابٌ موقوف لا يجدّد جلسته', async () => {
    const { token, userId } = await registerAndLogin();
    await db.query('UPDATE users SET is_active = FALSE WHERE id = $1', [userId]);
    const res = await renew(agedToken(token, 2 * DAY));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('[CRITICAL] الطلبات العادية والاستطلاع لا تمدّ الجلسة — التجديد صريحٌ وحده', async () => {
    const { token } = await registerAndLogin();
    const old = agedToken(token, 2 * DAY);
    for (const path of ['/api/cart', '/api/notifications', '/api/auth/me']) {
      const res = await api.get(path).set('Authorization', `Bearer ${old}`).expect(200);
      expect(JSON.stringify(res.body)).not.toContain('"token"');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.headers.authorization).toBeUndefined();
    }
  });

  it('حدّ التجديد الخادمي أقصر من طلب العميل (يومٌ) ويتحمّل فرق الساعات', () => {
    expect(RENEW_MIN_TOKEN_AGE_SECONDS).toBeLessThan(DAY);
    expect(RENEW_MIN_TOKEN_AGE_SECONDS).toBeGreaterThan(0);
  });
});
