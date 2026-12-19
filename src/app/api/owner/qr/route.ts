import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import { appOrigin, canShareQr } from '@/lib/config';
import { readShop } from '@/lib/shop';
import { admin, checked } from '@/lib/server/db';
import { requireShop } from '@/lib/server/owner';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { limit } from '@/lib/server/rate';

export function GET(request: Request) {
  return endpoint(async () => {
    const { shop, user } = await requireShop();
    await limit('qr-read:' + user.id, 60);
    const { format, download } = z.strictObject({
      format: z.enum(['png', 'svg']).default('png'), download: z.literal('1').optional()
    }).parse(Object.fromEntries(new URL(request.url).searchParams));
    const origin = appOrigin();
    if (!canShareQr(origin)) throw new HttpError(409, 'Set a public URL to share your QR code.');
    const value = new URL('/s/' + shop.slug, origin).href;
    const options = { width: 360, margin: 3, errorCorrectionLevel: 'M' } as const;
    const encoded = format === 'svg'
      ? await QRCode.toString(value, { ...options, type: 'svg' })
      : new Uint8Array(await QRCode.toBuffer(value, { ...options, type: 'png' }));
    if (download) checked(await admin().rpc('record_qr_download', {
      p_owner: user.id, p_shop: shop.id, p_origin: origin
    }));
    return new Response(encoded, { headers: {
      'Content-Type': format === 'svg' ? 'image/svg+xml' : 'image/png',
      'Cache-Control': 'no-store',
      ...(download ? { 'Content-Disposition': 'attachment; filename="printbridge-qr.' + format + '"' } : {})
    } });
  });
}

export function POST(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    const { db, user } = await requireShop();
    await limit('qr-regenerate:' + user.id, 12);
    await body(request, z.strictObject({}), 128);
    if (!canShareQr(appOrigin())) throw new HttpError(409, 'Set a public URL to share your QR code.');
    const shop = readShop(checked(await db.rpc('owner_rotate_qr', {
      p_owner: user.id, p_slug: randomBytes(16).toString('hex'), p_ip: null
    })));
    return json({ shop, qrUrl: new URL('/s/' + shop.slug, appOrigin()).href });
  });
}
