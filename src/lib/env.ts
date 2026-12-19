import 'server-only';
import { z } from 'zod';
import { publicEnv } from './config';

const serverSchema = z.object({
  SUPABASE_URL: z.url({ protocol: /^https?$/ }).refine((value) => {
    const url = new URL(value);
    return url.href === url.origin + '/';
  }).transform((value) => new URL(value).origin),
  SUPABASE_PUBLISHABLE_KEY: z.string().startsWith('sb_publishable_').min(25),
  SUPABASE_SECRET_KEY: z.string().startsWith('sb_secret_').min(25),
  SUPABASE_JWKS_URL: z.url({ protocol: /^https?$/ }),
  CRON_SECRET: z.string().min(32),
  TRACKING_SECRET: z.string().min(32),
  TURNSTILE_SECRET_KEY: z.string().min(1)
});

export function validateEnv() {
  publicEnv();
  const result = serverSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error('Invalid .env.local settings: ' + result.error.issues.map((issue) => issue.path.join('.')).join(', '));
  }
  return result.data;
}

let configured: z.output<typeof serverSchema> | undefined;
export function env() {
  return configured ??= validateEnv();
}
