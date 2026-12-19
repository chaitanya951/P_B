import { expect, it } from 'vitest';
import { defaults, shopInput, slugSchema } from '@/lib/shop';

it('validates shop options and only accepts non-identifying public slug syntax', () => {
  const shop = { name: 'North Prints', address: '10 Main Street', phone: '', workingHours: '', online: true, options: defaults };
  expect(shopInput.safeParse(shop).success).toBe(true);
  expect(shopInput.safeParse({ ...shop, options: { ...defaults, paperSizes: ['A4', 'A4'] } }).success).toBe(false);
  expect(slugSchema.safeParse('a'.repeat(32)).success).toBe(true);
  expect(slugSchema.safeParse('10000000-0000-4000-8000-000000000001').success).toBe(false);
});
