import { z } from 'zod';

export const password = z.string().min(12).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/);
export const ownerName = z.string().trim().min(1).max(100);
export const uuid = z.uuid();
export const captcha = z.string().min(1).max(2048);

export const authInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('register'), name: ownerName, email: z.email().max(254), password, captcha }),
  z.strictObject({ action: z.literal('login'), email: z.email().max(254), password: z.string().min(1).max(128), captcha }),
  z.strictObject({ action: z.literal('forgot'), email: z.email().max(254), captcha }),
  z.strictObject({ action: z.literal('reset'), password }),
  z.strictObject({ action: z.literal('logout') })
]);

export const bucket = 'print-documents';
