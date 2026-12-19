import 'server-only';
import { readShop, slugSchema, type PublicShop } from '@/lib/shop';
import { cleanName, magic, type fileInput } from '@/lib/uploads';
import type { z } from 'zod';
import { admin, checked } from './db';
import { HttpError } from './http';
import { limit } from './rate';
import { hashForDb, token } from './tokens';
import { uploadGrant } from './upload-grant';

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

export async function createDraft(shop: { id: string; qr_version: number }) {
  const secret = token();
  checked(await admin().from('upload_sessions').insert({
    shop_id: shop.id, qr_version: shop.qr_version, secret_hash: hashForDb(secret)
  }));
  return { token: secret };
}

function draftParams(shop: { id: string; slug: string }, secret: string) {
  return { p_shop: shop.id, p_slug: shop.slug, p_hash: hashForDb(secret) };
}

export async function grantUpload(shop: { id: string; slug: string }, secret: string, id: string, file: z.infer<typeof fileInput>) {
  if (magic(file.prefix) !== file.type) throw new HttpError(422, 'The file does not match an allowed document type.');
  const params = draftParams(shop, secret);
  const slot = checked(await admin().rpc('reserve_upload', {
    ...params, p_file: id, p_name: cleanName(file.name), p_mime: file.type, p_size: file.size
  }));
  const signature = await uploadGrant({ sub: slot.id, shop: shop.id, slug: shop.slug, draft: params.p_hash });
  return { id: slot.id, url: '/api/public/upload?grant=' + encodeURIComponent(signature) };
}

export async function removeUpload(shop: { id: string; slug: string }, secret: string, id: string) {
  checked(await admin().rpc('remove_upload', { ...draftParams(shop, secret), p_file: id }));
  return { ok: true };
}
