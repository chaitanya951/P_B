import { z } from 'zod';
import { uploadActions } from '@/lib/uploads';
import { createDraft, grantUpload, publicShop, publicShopView, removeUpload, verifyUpload } from '@/lib/server/customer';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { ipKey, limit, limitIp } from '@/lib/server/rate';

type Context = { params: Promise<{ slug: string }> };
const actions = z.discriminatedUnion('action', uploadActions);
export const maxDuration = 60;

export function GET(request: Request, context: Context) {
  return endpoint(async () => {
    await limitIp(request, 'shop-view', 80);
    return json({ shop: publicShopView(await publicShop((await context.params).slug)) });
  });
}

export function POST(request: Request, context: Context) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'shop-draft', 120);
    const input = await body(request, actions, 4096);
    const shop = await publicShop((await context.params).slug);
    if (!shop.is_online) throw new HttpError(409, 'The shop is offline. Please try again when it reopens.');
    switch (input.action) {
      case 'start':
        await Promise.all([limitIp(request, 'draft-create', 6), limit('draft-shop:' + shop.id, 40)]);
        return json(await createDraft(shop, ipKey(request)), 201);
      case 'sign':
        await Promise.all([limitIp(request, 'sign', 20), limit('sign-shop:' + shop.id, 120)]);
        return json(await grantUpload(shop, input.token, input.id, input.file, ipKey(request)), 201);
      case 'verify':
        await limitIp(request, 'verify-upload', 30);
        return json(await verifyUpload(shop, input.token, input.id));
      case 'remove':
        return json(await removeUpload(shop, input.token, input.id));
    }
  });
}
