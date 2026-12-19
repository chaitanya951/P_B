import 'server-only';
import { appOrigin } from '@/lib/config';
import { env } from '@/lib/env';
import { HttpError } from './http';

export async function verifyCaptcha(response: string) {
  const secret = env().TURNSTILE_SECRET_KEY;
  const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret, response }),
    signal: AbortSignal.timeout(6000)
  });
  if (!verify.ok) throw new HttpError(503, 'Verification is unavailable. Try again shortly.');
  const result = await verify.json();
  const local = /^[123]x0+AA$/.test(secret);
  if (!result.success || (!local && result.hostname !== new URL(appOrigin()).hostname)) {
    throw new HttpError(422, 'Verification expired. Complete the check and try again.');
  }
}

