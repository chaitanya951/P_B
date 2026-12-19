import { z } from 'zod';

const originSchema = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
}).transform((value) => new URL(value).origin);
const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: originSchema,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().startsWith('sb_publishable_').min(25),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().min(1),
  NEXT_PUBLIC_APP_BASE_URL: originSchema
});

export function appOrigin() {
  return originSchema.parse(process.env.NEXT_PUBLIC_APP_BASE_URL || 'http://localhost:3000');
}

export function publicEnv() {
  const result = schema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    NEXT_PUBLIC_APP_BASE_URL: process.env.NEXT_PUBLIC_APP_BASE_URL || 'http://localhost:3000'
  });
  if (!result.success) {
    throw new Error('Invalid .env.local settings: ' + result.error.issues.map((issue) => issue.path.join('.')).join(', '));
  }
  return result.data;
}

export const publicSupabase = {
  get url() { return publicEnv().NEXT_PUBLIC_SUPABASE_URL; },
  get key() { return publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; }
};
