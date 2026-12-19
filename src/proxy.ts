import { createServerClient } from '@supabase/ssr';
import { appOrigin } from '@/lib/config';
import { env } from '@/lib/env';
import { NextResponse, type NextRequest } from 'next/server';

const challenge = 'https://challenges.cloudflare.com';

function storageOrigins() {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!configured) return [];
  const storage = new URL(configured);
  const result = [storage.origin];
  const websocket = new URL(storage);
  websocket.protocol = storage.protocol === 'https:' ? 'wss:' : 'ws:';
  result.push(websocket.origin);
  if (storage.hostname.endsWith('.supabase.co')) {
    storage.hostname = storage.hostname.replace('.supabase.co', '.storage.supabase.co');
    result.push(storage.origin);
  }
  return result;
}

export async function proxy(request: NextRequest) {
  const site = new URL(appOrigin());
  const host = request.headers.get('host');
  const port = site.port ? ':' + site.port : '';
  // Old localhost tabs and Mailpit links must set cookies on the configured host.
  if (host !== site.host && ['localhost', '127.0.0.1', '[::1]'].some((loopback) => host === loopback + port)) {
    site.pathname = request.nextUrl.pathname;
    site.search = request.nextUrl.search;
    return NextResponse.redirect(site, { headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64');
  const origins = storageOrigins().join(' ');
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "' 'strict-dynamic' " + challenge +
      (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: " + origins,
    "connect-src 'self' " + challenge + ' ' + origins,
    'frame-src ' + challenge + ' ' + origins,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
  const refreshed: { name: string; value: string; options: import('@supabase/ssr').CookieOptions }[] = [];
  if (request.nextUrl.pathname.startsWith('/owner/') &&
      request.cookies.getAll().some(({ name }) => name.startsWith('sb-'))) {
    const settings = env();
    const client = createServerClient(settings.SUPABASE_URL, settings.SUPABASE_PUBLISHABLE_KEY, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (values) => {
          for (const cookie of values) request.cookies.set(cookie.name, cookie.value);
          refreshed.push(...values);
        }
      }
    });
    await client.auth.getClaims();
  }
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  for (const cookie of refreshed) response.cookies.set(cookie.name, cookie.value, cookie.options);
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  if (request.nextUrl.pathname.startsWith('/track/')) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  return response;
}

export const config = {
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico).*)']
};
