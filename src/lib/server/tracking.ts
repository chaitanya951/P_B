import 'server-only';
import { createHmac } from 'node:crypto';
import { env } from '@/lib/env';
import type { Tracking } from '@/lib/requests';
import { admin, checked } from './db';
import { HttpError } from './http';
import { limit } from './rate';
import { equal, hashForDb } from './tokens';

export function issuedTrackingToken(draftToken: string) {
  return createHmac('sha256', env().TRACKING_SECRET).update('printbridge:v1:').update(draftToken).digest().subarray(0, 16).toString('base64url');
}

export async function trackingRequest(token: string) {
  const digest = hashForDb(token);
  await limit('tracking-token:' + digest, 35);
  const row = checked(await admin().from('print_requests').select('id,shop_id,tracking_token_hash,status,created_at')
    .eq('tracking_token_hash', digest).maybeSingle());
  const match = equal(row?.tracking_token_hash || '\\x' + '0'.repeat(64), digest);
  if (!row || !match) throw new HttpError(404, 'This tracking link is unavailable or has expired.');
  await limit('tracking-shop:' + row.shop_id, 600);
  return row;
}

export async function track(token: string): Promise<Tracking & { topic: string }> {
  const row = await trackingRequest(token);
  return { ...await trackingSnapshot(row.id), topic: 'track:' + row.tracking_token_hash.slice(2) };
}

export async function trackingSnapshot(id: string): Promise<Tracking> {
  const request = checked(await admin().from('print_requests').select('id,status,created_at')
    .eq('id', id).maybeSingle());
  if (!request) throw new HttpError(404, 'This tracking link is unavailable or has expired.');
  const events = checked(await admin().from('status_events').select('status,note,created_at')
    .eq('request_id', request.id).order('created_at').order('id')) || [];
  return { status: request.status, created_at: request.created_at, events };
}

