'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ArrowRight, CloudUpload, FileText, MapPin, ShieldCheck, Trash2 } from 'lucide-react';
import { api, ApiError, message } from '@/lib/client';
import { compressImage, extensionType, fileAccept, sizeLabel, transfer, uploadId } from '@/lib/browser-upload';
import type { PublicShop } from '@/lib/shop';
import { magic, MAX_FILE, MAX_FILES, MAX_TOTAL, type FileType, type UploadGrant } from '@/lib/uploads';
import { CustomerShell } from './customer-shell';
import { CustomerReview } from './customer-review';
import { en } from '@/lib/i18n/en';

type Item = {
  key: string; file: File; type: FileType; prefix: number[]; preview?: string;
  progress: number; grant?: UploadGrant; sent?: boolean; reserved?: boolean;
  pages?: number | null; error?: string;
};

export function CustomerUpload({ slug }: { slug: string }) {
  const endpoint = '/api/public/shops/' + slug;
  const [shop, setShop] = useState<PublicShop>();
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState('');
  const [tracking, setTracking] = useState('');
  const [expired, setExpired] = useState(false);
  const [preview, setPreview] = useState<Item>();
  const [review, setReview] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const previewUrls = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    api<{ shop: PublicShop }>(endpoint).then(({ shop: value }) => { if (active) setShop(value); })
      .catch((issue) => { if (active) setError(message(issue)); });
    try {
      const saved = new URL(localStorage.getItem('printbridge:' + slug) ?? '', window.location.origin);
      if (saved.origin === window.location.origin && /^\/track\/[A-Za-z0-9_-]{22}$/.test(saved.pathname)) setTracking(saved.href);
    } catch {}
    const urls = previewUrls.current;
    return () => { active = false; urls.forEach((url) => URL.revokeObjectURL(url)); urls.clear(); };
  }, [endpoint, slug]);

  function revise(key: string, fields: Partial<Item>) {
    setItems((list) => list.map((item) => item.key === key ? { ...item, ...fields } : item));
  }


  async function addFiles(event: ChangeEvent<HTMLInputElement>, replacing?: Item) {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = '';
    if (!files.length) return;
    setSelecting(true); setError('');
    const accepted: Item[] = [];
    const retained = items.filter((item) => item.key !== replacing?.key);
    let total = retained.reduce((sum, item) => sum + item.file.size, 0);
    const errors: string[] = [];
    try {
      for (const original of files) {
        const originalPrefix = new Uint8Array(await original.slice(0, 16).arrayBuffer());
        const originalType = magic(originalPrefix);
        if (!originalType || originalType !== extensionType(original)) {
          errors.push(original.name + ' is not a supported document.');
          continue;
        }
        const file = !keepOriginal && originalType.startsWith('image/') && original.size <= 50_000_000
          ? await compressImage(original) : original;
        if (!file.size || file.size > MAX_FILE || total + file.size > MAX_TOTAL || retained.length + accepted.length >= MAX_FILES) {
          errors.push(file.name + ' exceeds the file or request limits.');
          continue;
        }
        const prefix = Array.from(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
        const type = magic(prefix);
        if (!type || prefix.length < 8 || type !== extensionType(file) || file.name.length > 250) {
          errors.push(file.name + ' is not a supported document.');
          continue;
        }
        const previewUrl = type === 'application/pdf' || type.startsWith('image/')
          ? URL.createObjectURL(new Blob([file], { type })) : undefined;
        if (previewUrl) previewUrls.current.add(previewUrl);
        accepted.push({ key: uploadId(), file, prefix, type, preview: previewUrl, progress: 0 });
        total += file.size;
      }
      if (replacing && accepted.length) {
        try { await release(replacing); }
        catch (issue) {
          if (accepted[0].preview) {
            URL.revokeObjectURL(accepted[0].preview);
            previewUrls.current.delete(accepted[0].preview);
          }
          setError(message(issue));
          return;
        }
        setItems((list) => list.map((item) => item.key === replacing.key ? accepted[0] : item));
      } else if (!replacing) setItems((previous) => [...previous, ...accepted]);
      if (errors.length) setError(errors.join(' '));
    } catch { setError('A selected file could not be opened. Try adding it again.'); }
    finally { setSelecting(false); }
  }

  async function release(item: Item) {
    if (item.reserved) await api(endpoint, 'POST', { action: 'remove', token, id: item.key });
    if (item.preview) { URL.revokeObjectURL(item.preview); previewUrls.current.delete(item.preview); }
    if (preview?.key === item.key) setPreview(undefined);
  }

  async function remove(item: Item) {
    setBusy(true); setError('');
    try {
      await release(item);
      setItems((list) => list.filter(({ key }) => key !== item.key));
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  async function uploadAll(only?: string) {
    setBusy(true); setError('');
    const starting = !token;
    try {
      const draft = token || (await api<{ token: string }>(endpoint, 'POST', { action: 'start' })).token;
      if (starting) setToken(draft);
      for (const item of items.filter(({ key, sent }) => !sent && (!only || key === only))) {
        revise(item.key, { error: undefined, reserved: true });
        try {
          const grant = await api<UploadGrant>(endpoint, 'POST', {
            action: 'sign', token: draft, id: item.key, file: { name: item.file.name, size: item.file.size, type: item.type, prefix: item.prefix }
          });
          revise(item.key, { grant });
          let verified: { pageCount: number | null } | undefined = grant.verified ? grant : undefined;
          const verify = () => api<{ pageCount: number | null }>(endpoint, 'POST', { action: 'verify', token: draft, id: item.key });
          if (!grant.verified && item.grant) {
            try { verified = await verify(); }
            catch (issue) { if (!(issue instanceof ApiError) || issue.status !== 409) throw issue; }
          }
          if (!grant.verified && !verified) {
            await transfer(grant, item.file, item.type, (progress) => revise(item.key, { progress }));
            verified = await verify();
          }
          revise(item.key, { sent: true, progress: 100, pages: verified?.pageCount ?? null });
        } catch (issue) {
          if (issue instanceof ApiError && issue.status === 404) setExpired(true);
          revise(item.key, { error: message(issue) });
        }
      }
    } catch (issue) { setError(message(issue)); }
    finally {
      setBusy(false);
    }
  }

  const unuploaded = items.some(({ sent }) => !sent);
  const uploaded = items.flatMap((item) => item.sent && item.grant
    ? [{ id: item.grant.id, pages: item.pages ?? null, name: item.file.name }] : []);

  if (confirmation) return <CustomerShell><section className="panel empty">
    <ShieldCheck size={36} aria-hidden /><h1 className="text-2xl font-bold">Request sent</h1>
    <p>{shop?.name} received your print request.</p>
    <a className="button primary" href={confirmation}>Track request <ArrowRight size={16} /></a>
  </section></CustomerShell>;

  return <CustomerShell>
    {!shop ? <div className="panel empty"><p role={error ? 'alert' : 'status'}>{error || 'Opening shop…'}</p></div> : <>
      <div className="customer-shop"><span className="shop-pin"><MapPin size={20} aria-hidden /></span><div>
        <strong>{shop.name}</strong><p>{shop.address}</p>{shop.workingHours && <p>{shop.workingHours}</p>}
      </div><span className={'status-toggle ' + (shop.online ? 'online' : '')}><span />{shop.online ? 'Online' : 'Offline'}</span></div>
      <div className="page-heading"><h1>Send documents</h1><p>Upload files to print at {shop.name}.</p></div>
      {tracking && <p className="notice"><a className="text-link" href={tracking}>Track your last request</a></p>}
      {!shop.online ? <div className="notice" role="status">This shop is offline. You can send files when the shop reopens.</div> : <>
        {!review && <section className="panel stack">
          <h2>Documents</h2>
          <label className="dropzone">
            <CloudUpload size={29} aria-hidden /><strong>Choose files</strong>
            <span>PDF, Word, JPG or PNG · Up to 25 MB each</span>
            <input type="file" aria-label="Choose documents" accept={fileAccept} multiple disabled={busy || selecting || expired} onChange={(event) => addFiles(event)} />
          </label>
          <label><input type="checkbox" checked={keepOriginal} disabled={busy || selecting}
            onChange={(event) => setKeepOriginal(event.target.checked)} /> Keep original images</label>
          <p className="muted text-sm">Large images are compressed when you add them unless you keep the originals.</p>
          <p className="muted text-sm">{items.length} of 10 files · {sizeLabel(items.reduce((sum, value) => sum + value.file.size, 0))} of 100 MB</p>
          {items.length > 0 && <ul className="file-list">
            {items.map((item) => <li key={item.key} className="file-card">
              <FileText size={22} aria-hidden />
              <div className="file-title"><strong>{item.file.name}</strong><small>{sizeLabel(item.file.size)}
                {item.sent && ' · Uploaded'}{item.pages && ' · ' + item.pages + (item.pages === 1 ? ' page' : ' pages')}</small>
                {!item.sent && (item.progress > 0 || (busy && item.grant)) &&
                  <progress max={100} value={item.progress} aria-label={'Upload progress for ' + item.file.name} />}
                {item.error && <small role="alert" className="file-error">{item.error}</small>}
                {item.error && <button type="button" className="button" disabled={busy || expired}
                  onClick={() => uploadAll(item.key)}>Upload failed, tap to retry</button>}
              </div>
              <div className="button-row">
                {item.preview && <button className="button" onClick={() => setPreview(item)}>Preview</button>}
                <label className="button focus-within:outline-2">
                  Replace
                  <input type="file" className="sr-only" aria-label={'Replace ' + item.file.name} accept={fileAccept}
                    disabled={busy || selecting || expired} onChange={(event) => addFiles(event, item)} />
                </label>
                <button className="button icon-button" aria-label={'Remove ' + item.file.name}
                  disabled={busy || selecting || expired} onClick={() => remove(item)}><Trash2 size={17} /></button>
              </div>
            </li>)}
          </ul>}
          {preview?.preview && <div className="stack">
            <button className="button justify-self-end" onClick={() => setPreview(undefined)}>Close preview</button>
            {preview.type.startsWith('image/') ? <img className="document-preview" src={preview.preview} alt={preview.file.name} />
              : <a className="text-link" href={preview.preview} target="_blank" rel="noopener noreferrer">Open PDF preview in a new tab</a>}
          </div>}
          {unuploaded && <button className="button primary justify-self-start"
            onClick={() => uploadAll()} disabled={busy || selecting || expired}>
            {busy ? 'Uploading…' : items.some(({ grant }) => grant) ? 'Upload remaining files' : 'Upload files'}<ArrowRight size={16} />
          </button>}
          {error && <p className="notice error" role="alert">{error}</p>}
        </section>}
        <CustomerReview shop={shop} slug={slug} token={token} documents={uploaded} review={review} setReview={setReview}
          eligible={!busy && !expired && items.length > 0 && uploaded.length === items.length} complete={setConfirmation} />
        <div className="privacy-note"><ShieldCheck size={22} aria-hidden /><div><strong>Document privacy</strong>
          <p>{en.documentPrivacy}</p></div>
        </div>
      </>}
    </>}
  </CustomerShell>;
}
