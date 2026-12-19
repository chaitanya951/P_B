import { z } from 'zod';
import { admin, checked } from '@/lib/server/db';
import { documentPages } from '@/lib/server/document';
import { endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { limitIp } from '@/lib/server/rate';
import { storage } from '@/lib/server/storage';
import { hash } from '@/lib/server/tokens';
import { verifyUploadGrant } from '@/lib/server/upload-grant';
import { fileType, MAX_FILE } from '@/lib/uploads';

const query = z.strictObject({ grant: z.string().min(1).max(1024) });

async function readUpload(request: Request, size: number) {
  if (!request.body) throw new HttpError(400, 'The document is empty.');
  const reader = request.body.getReader();
  const bytes = Buffer.allocUnsafe(size);
  const timeout = setTimeout(() => { void reader.cancel().catch(() => {}); }, 75_000);
  let offset = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (offset + part.value.byteLength > size) {
        void reader.cancel().catch(() => {});
        throw new HttpError(413, 'The file exceeds the reserved size.');
      }
      bytes.set(part.value, offset);
      offset += part.value.byteLength;
    }
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
  if (offset !== size) throw new HttpError(422, 'The file size changed during upload.');
  return bytes;
}

export function PUT(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'file-transfer', 120);
    const { grant } = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const claims = await verifyUploadGrant(grant);
    const declaredSize = Number(request.headers.get('content-length') ?? 0);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0 || declaredSize > MAX_FILE) {
      throw new HttpError(413, 'The file exceeds the upload limit.');
    }
    const type = fileType.parse(request.headers.get('content-type'));
    const db = admin();
    const slot = checked(await db.rpc('claim_upload', {
      p_shop: claims.shop, p_slug: claims.slug, p_hash: claims.draft, p_file: claims.sub
    }));
    if (slot.uploaded_at) return json({ pageCount: slot.page_count });
    let completed = false;
    try {
      if (type !== slot.mime_type || (declaredSize && declaredSize !== slot.size)) {
        throw new HttpError(422, 'The uploaded file differs from the selected file.');
      }
      const data = await readUpload(request, slot.size);
      const pages = await documentPages(data, type);
      const digest = hash(data).toString('hex');
      const bound = await db.rpc('bind_upload_content', { p_file: slot.id, p_lease: slot.lease_id, p_digest: digest });
      if (bound.error?.code === 'P0002') throw new HttpError(409, 'Remove this file and select it again.');
      checked(bound);
      const bucket = storage();
      const result = await bucket.upload(slot.storage_key, data, { contentType: type, upsert: false, cacheControl: '0' });
      if (result.error) {
        // A prior attempt can reach Storage before its acknowledgement reaches Postgres.
        const info = await bucket.info(slot.storage_key);
        if (info.error || Number(info.data.size) !== slot.size) {
          throw new HttpError(503, 'Upload storage is unavailable. Try again shortly.');
        }
      }
      checked(await db.rpc('finish_upload', {
        p_file: slot.id, p_lease: slot.lease_id, p_success: true, p_pages: pages
      }));
      completed = true;
      return json({ pageCount: pages });
    } finally {
      if (!completed) await db.rpc('finish_upload', {
        p_file: slot.id, p_lease: slot.lease_id, p_success: false, p_pages: null
      });
    }
  });
}
