import { z } from 'zod';
import { uploadActions } from '@/lib/uploads';
import { verifyCaptcha } from '@/lib/server/captcha';
import { createDraft, grantUpload, publicShop, publicShopView, removeUpload } from '@/lib/server/customer';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { limitIp } from '@/lib/server/rate';

type Context = { params: Promise<{ slug: string }> };
const actions = z.discriminatedUnion('action', uploadActions);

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
        await limitIp(request, 'draft-create', 20);
        await verifyCaptcha(input.captcha);
        return json(await createDraft(shop), 201);
      case 'sign':
        return json(await grantUpload(shop, input.token, input.id, input.file), 201);
      case 'remove':
        return json(await removeUpload(shop, input.token, input.id));
    }
  });
}
