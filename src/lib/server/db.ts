import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '@/lib/env';
import { HttpError } from './http';

export { admin } from '@/lib/supabase/admin';

export async function ownerClient(writeCookies = true) {
  const settings = env();
  const jar = await cookies();
  return createServerClient(settings.SUPABASE_URL, settings.SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (all) => {
        if (writeCookies) all.forEach(({ name, value, options }) => jar.set(name, value, options));
      }
    }
  });
}

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

export async function requireOwner(writeCookies = true) {
  const db = await ownerClient(writeCookies);
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new HttpError(401, 'Sign in to continue.');
  const settings = env();
  jwks ??= createRemoteJWKSet(new URL(settings.SUPABASE_JWKS_URL));
  let subject: string | undefined;
  try {
    const { payload } = await jwtVerify(session.access_token, jwks, {
      issuer: settings.SUPABASE_URL + '/auth/v1', audience: 'authenticated',
      algorithms: ['ES256', 'RS256', 'EdDSA'],
      requiredClaims: ['sub', 'exp']
    });
    if (payload.role === 'authenticated' && payload.is_anonymous !== true) subject = payload.sub;
  } catch {
    throw new HttpError(401, 'Sign in to continue.');
  }
  if (!subject) throw new HttpError(401, 'Sign in to continue.');
  const { data, error } = await db.auth.getUser(session.access_token);
  if (error || !data.user?.email_confirmed_at || data.user.id !== subject) {
    throw new HttpError(401, 'Sign in to continue.');
  }
  return { db, user: data.user, accessToken: session.access_token };
}

export function checked<T>(response: { data: T; error: { code?: string } | null }): T {
  if (response.error) {
    if (response.error.code === 'PB429') throw new HttpError(429, 'Too many pending uploads. Finish an existing request or try again later.');
    if (response.error.code === 'P0002') throw new HttpError(404, 'We couldn’t find that item.');
    if (response.error.code === '23505' || response.error.code === '40001') {
      throw new HttpError(409, 'This item changed. Refresh and try again.');
    }
    if (response.error.code === '22023') throw new HttpError(422, 'Check your selections and try again.');
    throw new Error('Database operation failed (' + (response.error.code || 'unknown') + ')');
  }
  return response.data;
}
