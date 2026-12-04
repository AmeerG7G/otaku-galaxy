import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import type { SessionData } from './session';

/**
 * `/bff/session/logout` (STEP 94): revokes THIS browser's session on the API,
 * then clears the cookie — always, whatever the API answers.
 */

const state = vi.hoisted(() => ({
  session: null as SessionData | null,
  logout: (): Promise<unknown> => Promise.resolve({ data: { loggedOut: true, revoked: true } }),
  calls: [] as { path: string; request: Record<string, unknown> }[],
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
  apiFetch: (path: string, request: Record<string, unknown>) => {
    state.calls.push({ path, request });
    return state.logout();
  },
}));

const { POST } = await import('@/app/bff/session/logout/route');

const SITE = 'http://127.0.0.1:3000';
const session: SessionData = { token: 'browser-jwt', exp: 4_000_000_000, user: { id: 'u', username: 'زبون', phone: '07700000000' } };
const hit = (origin = SITE) => POST(new Request(`${SITE}/bff/session/logout`, { method: 'POST', headers: { Origin: origin } }));

beforeEach(() => {
  vi.stubEnv('SITE_ORIGIN', SITE);
  state.session = session;
  state.calls = [];
  state.cleared = 0;
  state.logout = () => Promise.resolve({ data: { loggedOut: true, revoked: true } });
});

describe('POST /bff/session/logout', () => {
  it('[CRITICAL] revokes this session on the API with its own token, then clears the cookie', async () => {
    const response = await hit();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { loggedOut: true } });
    expect(state.calls).toEqual([
      // A short budget: a slow API must never hold the shopper on «تسجيل الخروج».
      { path: '/auth/logout', request: { method: 'POST', token: 'browser-jwt', timeoutMs: 3_000 } },
    ]);
    expect(state.cleared).toBe(1);
  });

  it('[CRITICAL] clears the cookie and answers 200 whatever the API does', async () => {
    for (const failure of [
      new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'تعذّر الاتصال بالخادم'),
      new ApiError(401, 'UNAUTHORIZED', 'الرمز منتهي أو غير صالح'),
      new ApiError(500, 'INTERNAL_ERROR', 'خطأ'),
      new Error('socket hang up'),
    ]) {
      state.cleared = 0;
      state.logout = () => Promise.reject(failure);
      const response = await hit();
      expect(response.status, String(failure)).toBe(200);
      // A failed revocation must not tell the browser to re-check the session.
      expect(response.headers.get('X-OG-Session-Ended')).toBeNull();
      expect(state.cleared, String(failure)).toBe(1);
    }
  });

  it('a repeated logout (no cookie any more) calls nothing and still succeeds', async () => {
    state.session = null;
    const response = await hit();
    expect(response.status).toBe(200);
    expect(state.calls).toEqual([]);
    expect(state.cleared).toBe(1);
  });

  it('a cross-site POST cannot sign anyone out', async () => {
    const response = await hit('https://evil.example');
    expect(response.status).toBe(403);
    expect(state.calls).toEqual([]);
    expect(state.cleared).toBe(0);
  });
});
