import { z } from 'zod';
import { env } from '@/lib/env';
import { endpoint, HttpError, json } from '@/lib/server/http';
import { sweep } from '@/lib/server/sweep';
import { equal } from '@/lib/server/tokens';

const query = z.strictObject({});

export function POST(request: Request) {
  return endpoint(async () => {
    const authorization = request.headers.get('authorization') ?? '';
    if (!equal(authorization, 'Bearer ' + env().CRON_SECRET)) {
      throw new HttpError(401, 'Sweep authorization required.');
    }
    query.parse(Object.fromEntries(new URL(request.url).searchParams));
    if (request.headers.has('origin') || Number(request.headers.get('content-length')) > 0 || request.headers.has('transfer-encoding')) throw new HttpError(400, 'Expected a bodyless local job request.');
    return json(await sweep());
  });
}
