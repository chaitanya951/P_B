import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { readShop, shopInput } from '@/lib/shop';
import { checked, requireOwner } from '@/lib/server/db';
import { body, endpoint, json, sameOrigin } from '@/lib/server/http';
import { limit } from '@/lib/server/rate';

export function PUT(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    const { db, user } = await requireOwner();
    await limit('shop-settings:' + user.id, 30);
    const input = await body(request, shopInput);
    const shop = checked(await db.rpc('owner_save_shop', {
      p_owner: user.id, p_name: input.name, p_address: input.address, p_phone: input.phone,
      p_hours: input.workingHours, p_online: input.online, p_options: input.options,
      p_slug: randomBytes(16).toString('hex'), p_ip: null
    }));
    return json({ shop: readShop(shop) });
  });
}

export function PATCH(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    const { db, user } = await requireOwner();
    await limit('shop-toggle:' + user.id, 30);
    const { online } = await body(request, z.strictObject({ online: z.boolean() }), 1024);
    const shop = checked(await db.rpc('owner_set_online', {
      p_owner: user.id, p_online: online, p_ip: null
    }));
    return json({ shop: readShop(shop) });
  });
}
