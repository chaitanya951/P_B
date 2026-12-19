import 'server-only';
import { createHash } from 'node:crypto';
import { admin } from '@/lib/supabase/admin';
import { HttpError } from './http';

// Next's local server accepts direct connections. Forwarded IP headers are client-controlled.
export async function limit(key: string, capacity: number) {
  const identity = createHash('sha256').update(key).digest('hex');
  const { data, error } = await admin().rpc('take_rate_limit', { p_key: identity, p_capacity: capacity });
  if (error) throw new HttpError(503, 'Rate limiting is unavailable. Try again shortly.');
  if (data !== true) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
}

export function limitIp(_request: Request, route: string, capacity: number) {
  return limit(route + ':local', capacity);
}
