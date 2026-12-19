import 'server-only';
import { requireOwner, checked } from './db';
import { limit } from './rate';
import { HttpError } from './http';

export async function shopOwner() {
  const context = await requireOwner();
  await limit('owner-api:' + context.user.id, 360);
  const shop = checked(await context.db.from('shops').select('*').eq('owner_id', context.user.id).maybeSingle());
  return { ...context, shop };
}

export async function requireShop() {
  const context = await shopOwner();
  if (!context.shop) throw new HttpError(404, 'Set up your shop first.');
  return { ...context, shop: context.shop };
}
