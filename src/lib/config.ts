import { z } from 'zod';

const originSchema = z.url({ protocol: /^https?$/ }).pipe(z.string().refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
})).transform((value) => new URL(value).origin);
const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: originSchema,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().startsWith('sb_publishable_').min(25)
});

export function appOrigin() {
  const onVercel = process.env.VERCEL === '1';
  const productionDomain = onVercel ? process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() : undefined;
  const configured = process.env.NEXT_PUBLIC_APP_BASE_URL?.trim();
  const result = originSchema.safeParse(configured || (productionDomain ? 'https://' + productionDomain : ''));
  if (!result.success) {
    throw new Error('Set NEXT_PUBLIC_APP_BASE_URL to the app origin or enable Vercel System Environment Variables.');
  }
  if (onVercel && !result.data.startsWith('https:')) {
    throw new Error('NEXT_PUBLIC_APP_BASE_URL must use HTTPS on Vercel.');
  }
  return result.data;
}

export function publicEnv() {
  const result = schema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  });
  if (!result.success) {
    throw new Error('Invalid environment settings: ' + result.error.issues.map((issue) => issue.path.join('.')).join(', '));
  }
  return result.data;
}

export const publicSupabase = {
  get url() { return publicEnv().NEXT_PUBLIC_SUPABASE_URL; },
  get key() { return publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; }
};

export function canShareQr(origin: string) {
  const hostname = new URL(origin).hostname.replace(/\.$/, '');
  if (hostname.startsWith('[')) return /^\[[23][\da-f]{0,3}:/i.test(hostname);
  if (/^\d+(?:\.\d+){3}$/.test(hostname)) {
    const [first, second] = hostname.split('.').map(Number);
    return first > 0 && first < 224 && first !== 10 && first !== 127 &&
      !(first === 192 && second === 168) && !(first === 172 && second >= 16 && second <= 31) &&
      !(first === 169 && second === 254) && !(first === 100 && second >= 64 && second <= 127) &&
      !(first === 198 && (second === 18 || second === 19));
  }
  return hostname.includes('.') && !/\.(localhost|local|internal)$/.test(hostname);
}

export function resumableStorageUrl(origin: string) {
  const url = new URL(origin);
  if (/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname)) {
    url.hostname = url.hostname.replace('.supabase.co', '.storage.supabase.co');
  }
  return new URL('/storage/v1/upload/resumable/sign', url).href;
}
