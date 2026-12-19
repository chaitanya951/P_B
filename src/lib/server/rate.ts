import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { env } from '@/lib/env';
import { admin } from '@/lib/supabase/admin';
import { HttpError } from './http';

export function ipKey(request: Request) {
  // Vercel replaces these headers at its edge. The tunnel script binds Next to loopback.
  const value = process.env.VERCEL === '1'
    ? request.headers.get('x-vercel-forwarded-for') ?? request.headers.get('x-forwarded-for')
    : process.env.PRINTBRIDGE_PROXY === 'cloudflare' ? request.headers.get('cf-connecting-ip') : 'local';
  const ip = value?.split(',')[0].trim() ?? '';
  if (ip !== 'local' && !isIP(ip)) throw new HttpError(503, 'Could not verify the client connection.');
  return createHmac('sha256', env().TRACKING_SECRET).update('rate-ip:' + ip).digest('hex');
}

export async function limit(key: string, capacity: number) {
  const identity = createHash('sha256').update(key).digest('hex');
  const { data, error } = await admin().rpc('take_rate_limit', { p_key: identity, p_capacity: capacity });
  if (error) throw new HttpError(503, 'Rate limiting is unavailable. Try again shortly.');
  if (data !== true) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
}

export function limitIp(request: Request, route: string, capacity: number) {
  return limit(route + ':' + ipKey(request), capacity);
}
