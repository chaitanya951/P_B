import { z } from 'zod';
import { groups, groupSchema } from '@/lib/requests';
import { checked } from '@/lib/server/db';
import { endpoint, json } from '@/lib/server/http';
import { requireShop } from '@/lib/server/owner';
import { requestColumns } from '@/lib/server/owner-requests';

const query = z.strictObject({ group: groupSchema, page: z.coerce.number().int().min(1).max(10000).default(1) });
const pageSize = 20;

export function GET(request: Request) {
  return endpoint(async () => {
    const input = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { db, shop } = await requireShop();
    const start = (input.page - 1) * pageSize;
    const result = await db.from('print_requests').select(requestColumns, { count: 'exact' })
      .eq('shop_id', shop.id).in('status', groups[input.group]).order('created_at', { ascending: false })
      .order('id').range(start, start + pageSize - 1);
    return json({ requests: checked(result), total: result.count, pageSize });
  });
}
