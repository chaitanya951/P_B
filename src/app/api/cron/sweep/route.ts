import { z } from 'zod';
import { env } from '@/lib/env';
import { body, endpoint, HttpError, json } from '@/lib/server/http';
import { sweep } from '@/lib/server/sweep';
import { equal } from '@/lib/server/tokens';

export const maxDuration = 60;
const query = z.strictObject({});

export function POST(request: Request) {
  return endpoint(async () => {
    const authorization = request.headers.get('authorization') ?? '';
    if (!equal(authorization, 'Bearer ' + env().CRON_SECRET)) {
      throw new HttpError(401, 'Sweep authorization required.');
    }
    query.parse(Object.fromEntries(new URL(request.url).searchParams));
    if (request.headers.has('origin')) throw new HttpError(400, 'Expected a job request.');
    if (request.headers.has('content-type') || Number(request.headers.get('content-length')) > 0) {
      await body(request, z.strictObject({}), 128);
    }
    return json(await sweep());
  });
}
