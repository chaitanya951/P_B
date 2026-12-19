import { endpoint, json } from '@/lib/server/http';
import { requireShop } from '@/lib/server/owner';

export function GET() {
  return endpoint(async () => {
    const { shop, accessToken } = await requireShop();
    return json({ topic: 'shop:' + shop.id, accessToken });
  });
}
