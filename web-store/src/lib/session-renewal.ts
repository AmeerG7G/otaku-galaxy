import { apiBaseUrl, bffSharedSecret, secureCookies } from './config';
import { clientIpFromHeaders, signedClientIpHeaders } from './client-ip';
import { cookieName, jwtExpiry, seal, unseal, type SessionData } from './session';

/**
 * The customer's sliding session on the web store (2026-11-20).
 *
 * The API token lives 90 days from issue; the API renews it on real activity
 * (`POST /auth/session/renew`). Here, real activity is a PAGE NAVIGATION: the proxy
 * runs only for pages — never for the BFF's JSON, assets or prefetches — so no
 * background call ever extends a session. At most once a day per browser
 * ([RENEW_AFTER_SECONDS]), the proxy asks the API for a fresh token and rewrites
 * the sealed cookie, whose lifetime follows the token.
 *
 * Renewal never signs anyone out: a failure (network, timeout, rejection) leaves
 * the cookie as it is. A rejected token is handled where it always was — the page
 * read redirects to `/bff/session/expired`, which re-checks and clears.
 */
export const RENEW_AFTER_SECONDS = 24 * 60 * 60;
const RENEW_TIMEOUT_MS = 3_000;

export interface RenewDeps {
  keys: readonly Buffer[];
  nowMs: number;
  /** Calls the API; returns the new token, or null when not renewed or failed. */
  renew: (token: string) => Promise<string | null>;
}

/** `iat` (seconds) from a JWT payload — no signature check; the API decides. */
export function jwtIssuedAt(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { iat?: unknown };
    return typeof decoded.iat === 'number' ? decoded.iat : null;
  } catch {
    return null;
  }
}

/**
 * The new sealed cookie value when the session is due for renewal and the API
 * renewed it; otherwise null (keep the cookie as it is).
 */
export async function renewedSessionValue(cookieValue: string | undefined, deps: RenewDeps): Promise<{ value: string; data: SessionData } | null> {
  const session = unseal(cookieValue, deps.keys, deps.nowMs);
  if (!session) return null;
  const issuedAt = jwtIssuedAt(session.token);
  if (issuedAt === null || deps.nowMs / 1000 - issuedAt < RENEW_AFTER_SECONDS) return null;
  const token = await deps.renew(session.token);
  if (!token) return null;
  const exp = jwtExpiry(token);
  if (!exp) return null;
  const data: SessionData = { token, exp, user: session.user };
  return { value: seal(data, deps.keys), data };
}

/** The real API call, with the shopper's signed IP as every BFF call carries it. */
export function apiRenewer(requestHeaders: Headers): (token: string) => Promise<string | null> {
  return async (token) => {
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
    const secret = bffSharedSecret();
    const ip = clientIpFromHeaders(requestHeaders);
    if (secret && ip) Object.assign(headers, signedClientIpHeaders(secret, ip));
    try {
      const response = await fetch(`${apiBaseUrl()}/auth/session/renew`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(RENEW_TIMEOUT_MS),
        cache: 'no-store',
      });
      if (!response.ok) return null;
      const body = (await response.json()) as { data?: { renewed?: boolean; token?: unknown } };
      return body.data?.renewed === true && typeof body.data.token === 'string' ? body.data.token : null;
    } catch {
      return null;
    }
  };
}

/** Cookie name and options — the same as `writeSession` (`server-session.ts`). */
export function sessionCookie(data: SessionData, nowMs: number) {
  const secure = secureCookies();
  return {
    name: cookieName(secure),
    options: {
      httpOnly: true,
      secure,
      sameSite: 'lax' as const,
      path: '/',
      maxAge: Math.max(0, Math.floor(data.exp - nowMs / 1000)),
    },
  };
}
