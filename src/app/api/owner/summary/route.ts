import { groups } from '@/lib/requests';
import { checked } from '@/lib/server/db';
import { endpoint, json } from '@/lib/server/http';
import { requireShop } from '@/lib/server/owner';

export function GET() {
  return endpoint(async () => {
    const { db, shop } = await requireShop();
    const counts = await Promise.all(Object.entries(groups).map(async ([group, statuses]) => {
      const result = await db.from('print_requests').select('id', { count: 'exact', head: true })
        .eq('shop_id', shop.id).in('status', statuses);
      checked(result);
      return [group, result.count || 0];
    }));
    return json(Object.fromEntries(counts));
  });
}
