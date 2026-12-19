import 'server-only';
import { uuid } from '@/lib/model';
import { checked } from './db';
import { HttpError } from './http';
import { requireShop } from './owner';

export const requestColumns = 'id,customer_name,customer_mobile,instructions,status,created_at,file_count,files_expire_at,files_purged_at';

export async function ownedRequest(value: string) {
  const id = uuid.parse(value);
  const context = await requireShop();
  const request = checked(await context.db.from('print_requests')
    .select(requestColumns).eq('id', id).eq('shop_id', context.shop.id).maybeSingle());
  if (!request) throw new HttpError(404, 'We couldn’t find that request.');
  return { ...context, request };
}
