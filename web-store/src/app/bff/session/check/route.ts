import { NextResponse } from 'next/server';
import { apiFetch, endsSession } from '@/lib/api';
import { siteOrigin } from '@/lib/config';
import { isSameOriginRequest } from '@/lib/security';
import { clearSession, readSession } from '@/lib/server-session';

/**
 * Re-check the browser's CURRENT session after a BFF call reported that the API
 * ended a session (`X-OG-Session-Ended`, 2026-11-20).
 *
 * That report was about the cookie the earlier request carried. This request
 * carries whatever cookie the browser holds now — possibly a newer sign-in. The
 * cookie is cleared only if the API rejects THIS token, so a slow response from an
 * old session can never sign out a newer one. A network failure keeps the cookie:
 * an unreachable API is not a sign-out.
 */
export async function POST(request: Request) {
  if (!isSameOriginRequest(request.headers, siteOrigin())) {
    return NextResponse.json({ error: { code: 'CROSS_ORIGIN_REJECTED' } }, { status: 403 });
  }
  const session = await readSession();
  if (!session) return noStore({ signedIn: false });
  try {
    await apiFetch('/auth/me', { token: session.token });
    return noStore({ signedIn: true });
  } catch (error) {
    if (!endsSession(error)) return noStore({ signedIn: true });
    await clearSession();
    return noStore({ signedIn: false });
  }
}

function noStore(body: { signedIn: boolean }) {
  return NextResponse.json({ data: body }, { headers: { 'Cache-Control': 'no-store' } });
}
