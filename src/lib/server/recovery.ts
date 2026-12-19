import 'server-only';
import { createHmac } from 'node:crypto';
import { env } from '@/lib/env';

export function recoveryProof(accessToken: string) {
  return createHmac('sha256', env().TRACKING_SECRET).update('printbridge:recovery:').update(accessToken).digest('base64url');
}
