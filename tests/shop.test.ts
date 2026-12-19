import { expect, it, vi } from 'vitest';
import { defaults, shopInput, slugSchema } from '@/lib/shop';

it('validates shop options and only accepts non-identifying public slug syntax', () => {
  const shop = { name: 'North Prints', address: '10 Main Street', phone: '', workingHours: '', online: true, options: defaults };
  expect(shopInput.safeParse(shop).success).toBe(true);
  expect(shopInput.safeParse({ ...shop, options: { ...defaults, paperSizes: ['A4', 'A4'] } }).success).toBe(false);
  expect(slugSchema.safeParse('a'.repeat(32)).success).toBe(true);
  expect(slugSchema.safeParse('10000000-0000-4000-8000-000000000001').success).toBe(false);
});

it('refuses QR generation for loopback and private network origins', async () => {
  const { canShareQr } = await import('@/lib/config');
  for (const origin of ['http://localhost:3000','http://127.0.0.1:3000','http://192.168.29.143','http://10.1.2.3',
    'http://172.16.3.4','http://[::1]:3000','http://[fd00::1]']) expect(canShareQr(origin)).toBe(false);
  expect(canShareQr('https://print.example.com')).toBe(true);
});

it('uses the Vercel production hostname when the explicit app origin is blank', async () => {
  const { appOrigin } = await import('@/lib/config');
  try {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'printbridge.vercel.app');
    vi.stubEnv('NEXT_PUBLIC_APP_BASE_URL', '');
    expect(appOrigin()).toBe('https://printbridge.vercel.app');
    vi.stubEnv('NEXT_PUBLIC_APP_BASE_URL', 'https://print.example');
    expect(appOrigin()).toBe('https://print.example');
    vi.stubEnv('NEXT_PUBLIC_APP_BASE_URL', 'https://print.example/order');
    expect(() => appOrigin()).toThrow(/Set NEXT_PUBLIC_APP_BASE_URL/);
    vi.stubEnv('NEXT_PUBLIC_APP_BASE_URL', '   ');
    vi.stubEnv('VERCEL', '0');
    expect(() => appOrigin()).toThrow(/Set NEXT_PUBLIC_APP_BASE_URL/);
  } finally {
    vi.unstubAllEnvs();
  }
});
