import { expect, it } from 'vitest';
import { cleanName, magic, mimeTypes, fileInput } from '@/lib/uploads';

it('recognizes supported signatures and excludes renamed executable files', () => {
  expect(magic(Buffer.from('%PDF-1.6'))).toBe(mimeTypes[0]);
  expect(magic(Buffer.from('d0cf11e0a1b11ae1', 'hex'))).toBe(mimeTypes[1]);
  expect(magic(Buffer.from('504b0304', 'hex'))).toBe(mimeTypes[2]);
  expect(magic(Buffer.from('ffd8ff', 'hex'))).toBe(mimeTypes[3]);
  expect(magic(Buffer.from('89504e470d0a1a0a', 'hex'))).toBe(mimeTypes[4]);
  expect(magic(Buffer.from('MZ'))).toBeUndefined();
});
it('normalizes filenames and validates upload size', () => {
  expect(cleanName('../invoice\\file.pdf')).toBe('_invoice_file.pdf');
  expect(fileInput.safeParse({ name: 'doc.pdf', size: 25_000_001, type: mimeTypes[0], prefix: [37,80,68,70,45,49,46,53] }).success).toBe(false);
});
