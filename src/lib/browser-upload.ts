import { bucket } from './model';
import { MAX_FILE, mimeTypes, type UploadGrant } from './uploads';

export function uploadId() {
  // getRandomValues also works when testing over local HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const key = Array.from(bytes, (part) => part.toString(16).padStart(2, '0')).join('');
  return key.slice(0, 8) + '-' + key.slice(8, 12) + '-' + key.slice(12, 16) + '-' + key.slice(16, 20) + '-' + key.slice(20);
}

type DirectGrant = Extract<UploadGrant, { verified: false }>;

export async function transfer(grant: DirectGrant, file: File, type: string, progress: (percent: number) => void) {
  if (grant.resumableUrl) {
    const { Upload } = await import('tus-js-client');
    return new Promise<void>((resolve, reject) => {
      const upload = new Upload(file, {
        endpoint: grant.resumableUrl!,
        headers: { 'x-signature': grant.token, 'x-upsert': 'false' },
        metadata: { bucketName: bucket, objectName: grant.path, contentType: type, cacheControl: '0' },
        retryDelays: [0, 1000, 3000, 5000],
        chunkSize: 6 * 1024 * 1024,
        removeFingerprintOnSuccess: true,
        fingerprint: async () => 'printbridge:' + grant.path,
        onProgress: (sent, total) => progress(Math.round(100 * sent / total)),
        onError: () => reject(new Error('Upload interrupted. Tap to retry.')),
        onSuccess: () => resolve()
      });
      void upload.findPreviousUploads().then((previous) => {
        if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
        upload.start();
      }).catch(() => upload.start());
    });
  }
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', grant.url);
    xhr.setRequestHeader('Content-Type', type);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('Cache-Control', 'max-age=0');
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round(100 * event.loaded / event.total));
    };
    xhr.onload = () => {
      // A prior transfer can succeed while its acknowledgement is lost.
      if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 409 ||
          (xhr.status === 400 && /"statusCode"\s*:\s*"?409/.test(xhr.responseText))) resolve();
      else reject(new Error('Upload failed. Tap to retry.'));
    };
    xhr.onerror = xhr.ontimeout = () => reject(new Error('Upload interrupted. Tap to retry.'));
    xhr.send(file);
  });
}

export async function compressImage(file: File) {
  if (!/\.(jpe?g|png)$/i.test(file.name) || typeof createImageBitmap !== 'function') return file;
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return file;
  try {
    const edge = Math.max(image.width, image.height);
    if (edge <= 2500 && file.size < 2_000_000) return file;
    const scale = Math.min(1, 2500 / edge);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return file;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!jpeg || (edge <= 2500 && jpeg.size >= file.size)) return file;
    return new File([jpeg], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg', lastModified: file.lastModified });
  } finally {
    image.close();
  }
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
