import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, endsSession } from './api';
import { isReminderEligible } from './format';
import { seal, unseal, type SessionData } from './session';
import { jwtIssuedAt, renewedSessionValue, RENEW_AFTER_SECONDS } from './session-renewal';

/**
 * The web store's sliding session and the late-401 race (2026-11-20).
 */

const state = vi.hoisted(() => ({
  session: null as SessionData | null,
  me: (): Promise<unknown> => Promise.resolve({ data: {} }),
  cleared: 0,
}));

vi.mock('@/lib/server-session', () => ({
  readSession: async () => state.session,
  clearSession: async () => {
    state.cleared += 1;
  },
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  apiFetch: (path: string) => {
    expect(path).toBe('/auth/me');
    return state.me();
  },
}));

const { POST: check } = await import('@/app/bff/session/check/route');

const SITE = 'http://127.0.0.1:3000';
const keys = [randomBytes(32)];
const user = { id: 'u1', username: 'زبون', phone: '07700000000' };
const DAY = 24 * 60 * 60;

function jwt(iat: number, exp: number, tag = 'a'): string {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ sub: 'u1', iat, exp, tag })}.sig`;
}

const checkRequest = (origin = SITE) =>
  check(new Request(`${SITE}/bff/session/check`, { method: 'POST', headers: { Origin: origin } }));

beforeEach(() => {
  vi.stubEnv('SITE_ORIGIN', SITE);
  state.session = { token: 'current-token', exp: 4_000_000_000, user };
  state.cleared = 0;
});

describe('POST /bff/session/check — clears only a session the API rejects NOW', () => {
  it('[CRITICAL] a newer sign-in is kept: the current cookie is accepted, nothing is cleared', async () => {
    state.me = () => Promise.resolve({ data: {} });
    const response = await checkRequest();
    expect((await response.json()).data.signedIn).toBe(true);
    expect(state.cleared).toBe(0);
  });

  it('a current cookie the API rejects is cleared', async () => {
    for (const error of [
      new ApiError(401, 'SESSION_REVOKED', 'x'),
      new ApiError(401, 'UNAUTHORIZED', 'x'),
      new ApiError(403, 'ACCOUNT_SUSPENDED', 'x'),
    ]) {
      state.cleared = 0;
      state.me = () => Promise.reject(error);
      expect((await (await checkRequest()).json()).data.signedIn).toBe(false);
      expect(state.cleared, error.code).toBe(1);
    }
  });

  it('[CRITICAL] an unreachable API or a 401 without an auth code keeps the cookie', async () => {
    for (const error of [new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'x'), new ApiError(401, 'UPSTREAM_ERROR', 'x')]) {
      state.me = () => Promise.reject(error);
      expect((await (await checkRequest()).json()).data.signedIn).toBe(true);
    }
    expect(state.cleared).toBe(0);
  });

  it('refuses another origin (it can clear a cookie)', async () => {
    const response = await checkRequest('https://evil.example');
    expect(response.status).toBe(403);
    expect(state.cleared).toBe(0);
  });
});

describe('endsSession — only the API codes end a session', () => {
  it('matches the app and the API', () => {
    expect(endsSession(new ApiError(401, 'UNAUTHORIZED', 'x'))).toBe(true);
    expect(endsSession(new ApiError(401, 'SESSION_REVOKED', 'x'))).toBe(true);
    expect(endsSession(new ApiError(403, 'ACCOUNT_SUSPENDED', 'x'))).toBe(true);
    expect(endsSession(new ApiError(401, 'UPSTREAM_ERROR', 'x'))).toBe(false);
    expect(endsSession(new ApiError(403, 'FORBIDDEN', 'x'))).toBe(false);
    expect(endsSession(new Error('network'))).toBe(false);
  });
});

describe('sliding session cookie (page navigation = activity)', () => {
  const nowMs = Date.UTC(2026, 10, 20, 12);
  const now = nowMs / 1000;

  function cookieFor(iat: number) {
    const token = jwt(iat, iat + 90 * DAY);
    return { token, value: seal({ token, exp: iat + 90 * DAY, user }, keys) };
  }

  it('reads iat from the token payload', () => {
    expect(jwtIssuedAt(jwt(123, 456))).toBe(123);
    expect(jwtIssuedAt('garbage')).toBeNull();
  });

  it('[CRITICAL] a day-old session is renewed: new token sealed, cookie lifetime follows the new expiry', async () => {
    const { token, value } = cookieFor(now - 2 * DAY);
    const fresh = jwt(now, now + 90 * DAY, 'fresh');
    const renew = vi.fn(async () => fresh);
    const renewed = await renewedSessionValue(value, { keys, nowMs, renew });
    expect(renew).toHaveBeenCalledWith(token);
    expect(renewed).not.toBeNull();
    const reopened = unseal(renewed!.value, keys, nowMs);
    expect(reopened?.token).toBe(fresh);
    expect(reopened?.exp).toBe(now + 90 * DAY);
    expect(reopened?.user).toEqual(user);
  });

  it('a session younger than a day: no API call at all', async () => {
    const { value } = cookieFor(now - (RENEW_AFTER_SECONDS - 60));
    const renew = vi.fn(async () => 'x');
    expect(await renewedSessionValue(value, { keys, nowMs, renew })).toBeNull();
    expect(renew).not.toHaveBeenCalled();
  });

  it('[CRITICAL] a failed or refused renewal keeps the cookie (null = leave it)', async () => {
    const { value } = cookieFor(now - 3 * DAY);
    expect(await renewedSessionValue(value, { keys, nowMs, renew: async () => null })).toBeNull();
  });

  it('no cookie, or an expired one: nothing to renew', async () => {
    const renew = vi.fn(async () => 'x');
    expect(await renewedSessionValue(undefined, { keys, nowMs, renew })).toBeNull();
    const expired = seal({ token: jwt(now - 100 * DAY, now - 10 * DAY), exp: now - 10 * DAY, user }, keys);
    expect(await renewedSessionValue(expired, { keys, nowMs, renew })).toBeNull();
    expect(renew).not.toHaveBeenCalled();
  });
});

describe('«ذكرني» eligibility', () => {
  const now = new Date('2026-11-20T00:00:00Z');
  it('unpriced with a date ahead only', () => {
    expect(isReminderEligible({ price: null, restockAt: '2026-12-01T00:00:00Z' }, now)).toBe(true);
    expect(isReminderEligible({ price: 5000, restockAt: '2026-12-01T00:00:00Z' }, now)).toBe(false);
    expect(isReminderEligible({ price: null, restockAt: null }, now)).toBe(false);
    expect(isReminderEligible({ price: null, restockAt: '2026-11-01T00:00:00Z' }, now)).toBe(false);
    expect(isReminderEligible({ price: null, restockAt: 'not-a-date' }, now)).toBe(false);
  });
});
