import 'server-only';
import { env } from '@/lib/env';
import { resumableStorageUrl } from '@/lib/config';
import { readShop, slugSchema, type PublicShop } from '@/lib/shop';
import { cleanName, fileType, magic, RESUMABLE_THRESHOLD, type fileInput } from '@/lib/uploads';
import type { z } from 'zod';
import { admin, checked } from './db';
import { HttpError } from './http';
import { limit } from './rate';
import { hashForDb, token } from './tokens';
import { storage } from './storage';
import { documentPages } from './document';

type Shop = { id: string; slug: string };

export async function publicShop(slug: string, capacity = 300) {
  slugSchema.parse(slug);
  await limit('shop:' + slug, capacity);
  const row = checked(await admin().from('shops').select('*').eq('slug', slug).maybeSingle());
  if (!row) throw new HttpError(404, 'This shop link has expired. Scan the shop’s current QR code.');
  return row;
}

export function publicShopView(row: Record<string, unknown>): PublicShop {
  const shop = readShop(row);
  return { name: shop.name, address: shop.address, phone: shop.phone, workingHours: shop.workingHours,
    online: shop.online, options: shop.options };
}

function draftParams(shop: Shop, secret: string) {
  return { p_shop: shop.id, p_slug: shop.slug, p_hash: hashForDb(secret) };
}

export async function createDraft(shop: Shop, ip: string) {
  const secret = token();
  checked(await admin().rpc('create_public_draft', { ...draftParams(shop, secret), p_ip: ip }));
  return { token: secret };
}

export async function grantUpload(shop: Shop, secret: string, id: string, file: z.infer<typeof fileInput>, ip: string) {
  if (magic(file.prefix) !== file.type) throw new HttpError(422, 'The file does not match an allowed document type.');
  const resumable = file.size > RESUMABLE_THRESHOLD;
  const slot = checked(await admin().rpc('reserve_public_upload', {
    ...draftParams(shop, secret), p_file: id, p_name: cleanName(file.name), p_mime: file.type,
    p_size: file.size, p_ip: ip
  }));
  if (slot.uploaded_at) return { id: slot.id, verified: true as const, pageCount: slot.page_count };
  const result = await storage().createSignedUploadUrl(slot.storage_key, { upsert: false });
  if (result.error) throw new HttpError(503, 'Upload storage is unavailable. Try again.');
  return {
    id: slot.id, verified: false as const, url: result.data.signedUrl, token: result.data.token, path: slot.storage_key,
    resumableUrl: resumable ? resumableStorageUrl(env().SUPABASE_URL) : null
  };
}

async function readStoredBytes(stream: ReadableStream<Uint8Array>, size: number) {
  const bytes = Buffer.allocUnsafe(size);
  const reader = stream.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > size) {
        void reader.cancel().catch(() => {});
        throw new HttpError(422, 'The uploaded file size changed. Replace this file.');
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== size) throw new HttpError(422, 'The uploaded file size changed. Replace this file.');
  return bytes;
}

export async function verifyUpload(shop: Shop, secret: string, id: string) {
  const db = admin();
  const slot = checked(await db.rpc('claim_upload', { ...draftParams(shop, secret), p_file: id }));
  if (slot.uploaded_at) return { pageCount: slot.page_count };
  const bucket = storage();
  let success = false;
  let pages: number | null = null;
  try {
    const info = await bucket.info(slot.storage_key);
    if (info.error) {
      if (String(info.error.status) === '404') throw new HttpError(409, 'The upload hasn’t finished. Tap to retry.');
      throw new HttpError(503, 'Upload storage is unavailable. Tap to retry.');
    }
    if (Number(info.data.size) !== slot.size) throw new HttpError(422, 'The uploaded file size changed. Replace this file.');
    if ((info.data.contentType && info.data.contentType.split(';')[0] !== slot.mime_type) ||
        (info.data.contentEncoding && info.data.contentEncoding !== 'identity')) {
      throw new HttpError(422, 'The uploaded file format changed. Replace this file.');
    }
    const download = await bucket.download(slot.storage_key, {}, { cache: 'no-store' }).asStream();
    if (download.error) throw new HttpError(503, 'Could not validate the upload. Tap to retry.');
    pages = await documentPages(await readStoredBytes(download.data, slot.size), fileType.parse(slot.mime_type));
    success = true;
  } finally {
    checked(await db.rpc('finish_upload', {
      p_file: slot.id, p_lease: slot.lease_id, p_success: success, p_pages: pages
    }));
  }
  return { pageCount: pages };
}

export async function removeUpload(shop: Shop, secret: string, id: string) {
  checked(await admin().rpc('remove_upload', { ...draftParams(shop, secret), p_file: id }));
  return { ok: true };
}
