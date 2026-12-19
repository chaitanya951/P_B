import { z } from 'zod';
import { admin, checked } from '@/lib/server/db';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { ownedRequest } from '@/lib/server/owner-requests';
import { announceRequest } from '@/lib/server/request-updates';
import { limit } from '@/lib/server/rate';

const change = z.strictObject({
  status: z.enum(['viewed','printing','ready','completed','rejected']),
  note: z.string().trim().max(500).optional()
}).refine((input) => !input.note || input.status === 'rejected');

export function PATCH(input: Request, context: { params: Promise<{ id: string }> }) {
  return endpoint(async () => {
    sameOrigin(input);
    const details = await body(input, change, 4096);
    const { user, request } = await ownedRequest((await context.params).id);
    await limit('owner-status:' + user.id, 60);
    const result = await admin().rpc('change_print_status', {
      p_request: request.id, p_owner: user.id, p_hash: null,
      p_status: details.status, p_note: details.note || null, p_ip: null
    });
    if (result.error?.code === '40001') throw new HttpError(409, 'That status change is no longer available. Refresh the request.');
    const status = checked(result).status;
    announceRequest(request.id);
    return json({ status });
  });
}
