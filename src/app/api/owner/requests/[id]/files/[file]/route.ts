import { z } from 'zod';
import { uuid } from '@/lib/model';
import { isWord } from '@/lib/uploads';
import { admin, checked } from '@/lib/server/db';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { ownedRequest } from '@/lib/server/owner-requests';
import { limit } from '@/lib/server/rate';
import { signedRead } from '@/lib/server/storage';

export function POST(input: Request, context: { params: Promise<{ id: string; file: string }> }) {
  return endpoint(async () => {
    sameOrigin(input);
    const { id, file } = await context.params;
    const { db, request, user } = await ownedRequest(id);
    await limit('owner-file:' + user.id, 90);
    const { access } = await body(input, z.strictObject({ access: z.enum(['preview', 'download']) }), 512);
    const expires = Math.min(60, Math.floor((Date.parse(request.files_expire_at) - Date.now()) / 1000));
    if (expires < 2 || request.files_purged_at) throw new HttpError(410, 'The files for this request have expired.');
    const row = checked(await db.from('request_files').select('id,storage_key,mime_type,original_name')
      .eq('id', uuid.parse(file)).eq('request_id', request.id).eq('scan_status', 'not_scanned').is('deleted_at', null).maybeSingle());
    if (!row) throw new HttpError(404, 'This document is unavailable.');
    if (access === 'preview' && isWord(row.mime_type)) throw new HttpError(404, 'Word documents are available for download.');

    const url = await signedRead(row.storage_key, expires, access === 'download' ? row.original_name : undefined);
    checked(await admin().from('audit_logs').insert({
      owner_id: user.id, action: 'file_' + access, target: row.id, ip: null
    }));
    return json({ url });
  });
}
