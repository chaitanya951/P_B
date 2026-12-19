import 'server-only';
import { fromBuffer } from 'yauzl';
import { magic, mimeTypes, type FileType } from '@/lib/uploads';
import { HttpError } from './http';

function isDocx(bytes: Buffer) {
  return new Promise<boolean>((resolve) => {
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip || zip.entryCount > 10_000) {
        zip?.close();
        resolve(false);
        return;
      }
      const required = new Set(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
      zip.on('entry', (entry) => {
        if (!(entry.generalPurposeBitFlag & 1)) required.delete(entry.fileName);
        zip.readEntry();
      });
      zip.on('error', () => { zip.close(); resolve(false); });
      zip.on('end', () => { zip.close(); resolve(required.size === 0); });
      zip.readEntry();
    });
  });
}

const wordStream = Buffer.from('WordDocument\0', 'utf16le');

function isDoc(bytes: Buffer) {
  // A compound file's directory consists of aligned 128-byte entries.
  for (let offset = 512; offset + 128 <= bytes.length; offset += 128) {
    if (bytes[offset + 66] === 2 && bytes.readUInt16LE(offset + 64) === wordStream.length &&
        bytes.subarray(offset, offset + wordStream.length).equals(wordStream)) return true;
  }
  return false;
}

function pdfPages(bytes: Buffer) {
  // Classic PDF page dictionaries are readable without expanding compressed object streams.
  const source = bytes.toString('latin1');
  if (/\/ObjStm\b|\/Encrypt\b/.test(source)) return null;
  const counts = [...source.matchAll(/\/Type\s*\/Pages\b[^<>]{0,2048}?\/Count\s+(\d{1,6})\b/g)];
  return counts.length === 1 ? Number(counts[0][1]) || null : null;
}
export async function documentPages(bytes: Buffer, type: FileType): Promise<number | null> {
  if (magic(bytes) !== type || (type === mimeTypes[1] && !isDoc(bytes)) ||
      (type === mimeTypes[2] && !await isDocx(bytes))) {
    throw new HttpError(422, 'The uploaded file does not match its document type.');
  }
  if (type === mimeTypes[3] || type === mimeTypes[4]) return 1;
  return type === mimeTypes[0] ? pdfPages(bytes) : null;
}
