import { z } from 'zod';
import { trackingToken } from '@/lib/requests';
import { admin, checked } from '@/lib/server/db';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { limitIp } from '@/lib/server/rate';
import { hashForDb } from '@/lib/server/tokens';
import { announceRequest } from '@/lib/server/request-updates';
import { track, trackingRequest, trackingSnapshot } from '@/lib/server/tracking';

export function POST(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'track', 120);
    const input = await body(request, z.strictObject({ token: trackingToken }), 512);
    return json(await track(input.token));
  });
}

export function PATCH(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'cancel', 12);
    const { token } = await body(request, z.strictObject({ token: trackingToken }), 512);
    const row = await trackingRequest(token);
    const result = await admin().rpc('change_print_status', {
      p_request: row.id, p_owner: null, p_hash: hashForDb(token), p_status: 'cancelled', p_note: null, p_ip: null
    });
    if (result.error?.code === '40001') throw new HttpError(409, 'The shop already started this request. It can no longer be cancelled.');
    checked(result);
    announceRequest(row.id);
    return json(await trackingSnapshot(row.id));
  });
}
