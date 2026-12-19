import { z } from 'zod';
import { uuid } from './model';

export const mimeTypes = [
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg', 'image/png'
] as const;

export const RESUMABLE_THRESHOLD = 6 * 1024 * 1024;
export const MAX_FILE = 25_000_000;
export const MAX_TOTAL = 100_000_000;
export const MAX_FILES = 10;
export const uploadToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const fileType = z.enum(mimeTypes);
export type FileType = z.infer<typeof fileType>;

export const fileInput = z.strictObject({
  name: z.string().min(1).max(250), type: fileType, size: z.int().min(1).max(MAX_FILE),
  prefix: z.array(z.int().min(0).max(255)).min(8).max(16)
});

export const uploadActions = [
  z.strictObject({ action: z.literal('start') }),
  z.strictObject({ action: z.literal('sign'), token: uploadToken, id: uuid, file: fileInput }),
  z.strictObject({ action: z.literal('verify'), token: uploadToken, id: uuid }),
  z.strictObject({ action: z.literal('remove'), token: uploadToken, id: uuid }),
] as const;

export function magic(bytes: ArrayLike<number>): FileType | undefined {
  const starts = (...prefix: number[]) => prefix.every((byte, i) => bytes[i] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return mimeTypes[0];
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return mimeTypes[1];
  if (starts(0x50, 0x4b, 3, 4)) return mimeTypes[2];
  if (starts(0xff, 0xd8, 0xff)) return mimeTypes[3];
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return mimeTypes[4];
}

export function cleanName(name: string) {
  return name.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim().replace(/^\.+/, '').trim().slice(0, 160) || 'document';
}

export function isWord(type: string) {
  return type === mimeTypes[1] || type === mimeTypes[2];
}

export type UploadGrant =
  | { id: string; verified: true; pageCount: number | null }
  | { id: string; verified: false; url: string; token: string; path: string; resumableUrl: string | null };