import 'server-only';
import { execFile } from 'node:child_process';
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

const countPdfScript = `
  const { PDFDocument } = require('pdf-lib');
  (async () => {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const doc = await PDFDocument.load(Buffer.concat(chunks), { updateMetadata: false });
    process.stdout.write(String(doc.getPageCount()));
  })().catch(() => { process.exitCode = 1; });
`;

function pdfPages(bytes: Buffer) {
  return new Promise<number | null>((resolve) => {
    // Document parsing is optional metadata. Bound its memory, time, and output.
    const child = execFile(process.execPath, ['--max-old-space-size=96', '-e', countPdfScript], {
      timeout: 5000, maxBuffer: 4096, windowsHide: true, env: { NODE_ENV: 'production', SystemRoot: process.env.SystemRoot }
    }, (error, stdout) => {
      const count = Number(stdout);
      resolve(!error && Number.isSafeInteger(count) && count > 0 ? count : null);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(bytes);
  });
}

export async function documentPages(bytes: Buffer, type: FileType): Promise<number | null> {
  if (magic(bytes) !== type || (type === mimeTypes[1] && !isDoc(bytes)) ||
      (type === mimeTypes[2] && !await isDocx(bytes))) {
    throw new HttpError(422, 'The uploaded file does not match its document type.');
  }
  if (type === mimeTypes[3] || type === mimeTypes[4]) return 1;
  return type === mimeTypes[0] ? pdfPages(bytes) : null;
}
