import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { env } from '@/lib/env';
import { uuid } from '@/lib/model';
import { slugSchema } from '@/lib/shop';
import { HttpError } from './http';

const grantClaims = z.object({
  sub: uuid,
  shop: uuid,
  slug: slugSchema,
  draft: z.string().regex(/^\\x[0-9a-f]{64}$/)
});
const signingKey = () => new TextEncoder().encode(env().TRACKING_SECRET);

export async function uploadGrant({ sub, shop, slug, draft }: z.infer<typeof grantClaims>) {
  return new SignJWT({ shop, slug, draft }).setSubject(sub)
    .setProtectedHeader({ alg: 'HS256', typ: 'printbridge-upload+jwt' })
    .setIssuer('printbridge').setAudience('upload').setIssuedAt().setExpirationTime('3m').sign(signingKey());
}

export async function verifyUploadGrant(value: string) {
  if (value.length > 1024) throw new HttpError(401, 'Upload link expired. Retry this file.');
  try {
    const { payload } = await jwtVerify(value, signingKey(), {
      issuer: 'printbridge', audience: 'upload', algorithms: ['HS256'], typ: 'printbridge-upload+jwt',
      maxTokenAge: '3m', requiredClaims: ['sub', 'exp']
    });
    return grantClaims.parse(payload);
  } catch {
    throw new HttpError(401, 'Upload link expired. Retry this file.');
  }
}
