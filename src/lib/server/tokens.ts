import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const token = () => randomBytes(32).toString('base64url');
export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest();
export const hashForDb = (value: string) => '\\x' + hash(value).toString('hex');

export function equal(left: string, right: string) {
  return timingSafeEqual(hash(left), hash(right));
}
