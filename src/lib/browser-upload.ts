import { MAX_FILE, mimeTypes, type UploadGrant } from './uploads';

export function uploadId() {
  // getRandomValues is available over local LAN HTTP on customer devices.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const key = Array.from(bytes, (part) => part.toString(16).padStart(2, '0')).join('');
  return [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20)].join('-');
}

export function transfer(grant: UploadGrant, file: File, type: string, progress: (percent: number) => void) {
  return new Promise<{ pageCount: number | null }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', grant.url);
    xhr.setRequestHeader('Content-Type', type);
    xhr.responseType = 'json';
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round(100 * event.loaded / event.total));
    };
    xhr.onload = () => {
      if (xhr.status === 200 && xhr.response) resolve(xhr.response);
      else reject(new Error(xhr.response?.error || 'Upload interrupted. Retry this file.'));
    };
    xhr.onerror = xhr.ontimeout = () => reject(new Error('Upload interrupted. Retry this file.'));
    xhr.send(file);
  });
}

export function extensionType(file: File) {
  const name = file.name.toLowerCase();
  return name.endsWith('.pdf') ? mimeTypes[0]
    : name.endsWith('.doc') ? mimeTypes[1]
    : name.endsWith('.docx') ? mimeTypes[2]
    : /\.jpe?g$/.test(name) ? mimeTypes[3]
    : name.endsWith('.png') ? mimeTypes[4]
    : undefined;
}

export function sizeLabel(size: number) {
  if (size === 0) return '0 KB';
  return size >= 1_000_000 ? (size / 1_000_000).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1000)) + ' KB';
}

export const fileAccept = '.pdf,.doc,.docx,.jpg,.jpeg,.png';
export const fileSizeLabel = sizeLabel(MAX_FILE).replace('.0', '');
