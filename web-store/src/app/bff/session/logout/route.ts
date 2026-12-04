import { apiFetch } from '@/lib/api';
import { bffJson, handleBff } from '@/lib/bff';
import { clearSession } from '@/lib/server-session';

/** The API gets this long to revoke the session; the cookie is dropped either way. */
const LOGOUT_API_TIMEOUT_MS = 3_000;

/**
 * Logout ends this browser's session on the API (`POST /auth/logout`, STEP 94),
 * then drops the cookie.
 *
 * Only this browser's session is revoked: the shopper's app and other browsers
 * stay signed in. The API call is best effort: unreachable, slow, or rejecting
 * (an expired or already revoked token answers 200 `revoked: false` anyway),
 * the cookie is still cleared and the shopper is signed out here. The token was
 * never readable by page scripts, so nothing else holds it.
 */
export async function POST(request: Request) {
  return handleBff(request, { auth: false }, async ({ session }) => {
    if (session) {
      try {
        await apiFetch('/auth/logout', { method: 'POST', token: session.token, timeoutMs: LOGOUT_API_TIMEOUT_MS });
      } catch (error) {
        console.error('[logout] server-side revocation skipped:', (error as Error)?.message);
      }
    }
    await clearSession();
    return bffJson(200, { data: { loggedOut: true } });
  });
}
