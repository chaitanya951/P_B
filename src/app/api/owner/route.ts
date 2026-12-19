import { z } from 'zod';
import { ownerName } from '@/lib/model';
import { readShop } from '@/lib/shop';
import { appOrigin, canShareQr } from '@/lib/config';
import { checked, requireOwner } from '@/lib/server/db';
import { limit } from '@/lib/server/rate';
import { shopOwner } from '@/lib/server/owner';
import { body, endpoint, json, sameOrigin } from '@/lib/server/http';

export function GET() {
  return endpoint(async () => {
    const { db, user, shop } = await shopOwner();
    const owner = checked(await db.from('owners').select('name').eq('id', user.id).single());
    const origin = appOrigin();
    const previousDownload = shop && !shop.qr_download_origin
      ? checked(await db.from('audit_logs').select('id').eq('action', 'qr_download').eq('target', shop.id).limit(1))
      : null;
    return json({
      profile: { name: owner?.name || 'Shop owner', email: user.email },
      shop: shop ? readShop(shop) : null,
      qrUrl: shop && canShareQr(origin) ? new URL('/s/' + shop.slug, origin).href : null,
      qrOutdated: Boolean(shop?.qr_download_origin ? shop.qr_download_origin !== origin : previousDownload?.length)
    });
  });
}

export function PATCH(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    const { db, user } = await requireOwner();
    await limit('owner-profile:' + user.id, 30);
    const { name } = await body(request, z.strictObject({ name: ownerName }), 1024);
    checked(await db.from('owners').update({ name }).eq('id', user.id).select('id').single());
    return json({ name });
  });
}

