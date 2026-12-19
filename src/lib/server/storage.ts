import 'server-only';
import { bucket } from '@/lib/model';
import { admin } from './db';
import { HttpError } from './http';

export const storage = () => admin().storage.from(bucket);

export async function signedRead(path: string, ttl: number, name?: string) {
  const result = await storage().createSignedUrl(path, ttl, name ? { download: name } : {});
  if (result.error) throw new HttpError(404, 'This document is unavailable.');
  return result.data.signedUrl;
}

export async function removeObject(path: string) {
  const result = await storage().remove([path]);
  if (result.error) throw new Error('Storage deletion failed');
  const check = await storage().exists(path);
  if (check.data !== false) throw new Error('Storage could not verify deletion');
}
