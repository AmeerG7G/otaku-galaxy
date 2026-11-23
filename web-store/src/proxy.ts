import { NextResponse, type NextRequest } from 'next/server';
import { extraImageOrigins, mediaOrigin, secureCookies, sessionSealKeys } from '@/lib/config';
import { cookieName } from '@/lib/session';
import { apiRenewer, renewedSessionValue, sessionCookie } from '@/lib/session-renewal';

/**
 * A fresh script nonce and Content-Security-Policy for every page.
 *
 * Next.js reads the policy from the request header and puts the nonce on its
 * own scripts, so only scripts this server rendered can run. Every page is
 * rendered per request (the layout reads the session cookie), which nonces
 * require. Styles allow inline attributes: the risk there is small, and
 * nonce-only styles would break the framework's injected styles.
 *
 * Images: this site plus the API's media origin (`/uploads/...`), where
 * product images come from, plus any origin listed in `CSP_EXTRA_IMG_ORIGINS`
 * (e.g. the dev seed's placeholder host).
 */
export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isDev = process.env.NODE_ENV === 'development';
  const media = mediaOrigin();
  const https = request.nextUrl.protocol === 'https:';

  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    ['img-src', "'self'", 'data:', 'blob:', media, ...extraImageOrigins()].join(' '),
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  await renewSession(request, response);
  return response;
}

/**
 * A page navigation is real activity: renew the customer's sliding session when
 * it is a day old (`lib/session-renewal.ts`). Never fails the page — any error
 * keeps the cookie as it was.
 */
async function renewSession(request: NextRequest, response: NextResponse) {
  try {
    const nowMs = Date.now();
    const current = request.cookies.get(cookieName(secureCookies()))?.value;
    if (!current) return;
    const renewed = await renewedSessionValue(current, {
      keys: sessionSealKeys(),
      nowMs,
      renew: apiRenewer(request.headers),
    });
    if (!renewed) return;
    const { name, options } = sessionCookie(renewed.data, nowMs);
    response.cookies.set(name, renewed.value, options);
  } catch (error) {
    console.error('[proxy] session renewal skipped:', (error as Error)?.message);
  }
}

export const config = {
  matcher: [
    {
      // Pages only: not the BFF's JSON, not static assets, not prefetches.
      source: '/((?!bff/|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
