'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Download, Link2, QrCode, RotateCw, Store } from 'lucide-react';
import { api, message } from '@/lib/client';
import { defaults, paperSizes, type ShopInput } from '@/lib/shop';
import { useOwner } from './owner-shell';

export function ShopSetup() {
  return <div className="panel empty"><Store size={29} /><h2>Set up your shop</h2>
    <p>Add your shop details to create a customer QR code.</p>
    <Link className="button primary" href="/owner/settings">Open shop settings <ArrowUpRight size={16} /></Link></div>;
}

export function ShopSettings() {
  const { data, refresh } = useOwner();
  const current = data.shop;
  const [options, setOptions] = useState(current?.options ?? defaults);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNote(''); setError('');
    const fields = new FormData(event.currentTarget);
    const input: ShopInput = {
      name: String(fields.get('name')), address: String(fields.get('address')), phone: String(fields.get('phone')),
      workingHours: String(fields.get('hours')), online: current?.online ?? false, options
    };
    try {
      await api('/api/owner/shop', 'PUT', input);
      setNote(current ? 'Settings saved.' : 'Shop created. Set it online when you’re ready.');
      await refresh();
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  return <>
    <div className="page-heading"><h1>Shop Settings</h1><p>Manage your shop information and available print options.</p></div>
    <form className="stack" onSubmit={save}>
      <section className="panel stack"><h2>Shop details</h2><div className="field-grid">
        <label>Shop name<input name="name" required maxLength={100} defaultValue={current?.name} /></label>
        <label>Shop phone<input name="phone" type="tel" maxLength={32} defaultValue={current?.phone} /></label>
        <label>Address<textarea name="address" required maxLength={300} defaultValue={current?.address} /></label>
        <label>Working hours<textarea name="hours" maxLength={250} defaultValue={current?.workingHours} placeholder="Mon–Sat, 9 AM–6 PM" /></label>
      </div></section>
      <section className="panel stack"><h2>Print options</h2>
        <div className="checkbox-grid">
          {([['colour', 'Colour'], ['duplex', 'Double-sided'], ['binding', 'Binding'], ['lamination', 'Lamination']] as const).map(([key, label]) =>
            <label key={key}><input type="checkbox" checked={options[key]} onChange={(event) =>
              setOptions((value) => ({ ...value, [key]: event.target.checked }))} />{label}</label>)}
        </div>
        <fieldset className="stack"><legend>Paper sizes</legend><div className="checkbox-grid">
          {paperSizes.map((size) => <label key={size}><input type="checkbox" checked={options.paperSizes.includes(size)}
            onChange={(event) => setOptions((value) => ({ ...value, paperSizes: event.target.checked
              ? [...value.paperSizes, size] : value.paperSizes.filter((item) => item !== size) }))} />{size}</label>)}
        </div></fieldset>
        <label>Maximum copies per file<input className="small-number" type="number" min={1} max={999} required
          value={Number.isNaN(options.maxCopies) ? '' : options.maxCopies} onChange={(event) =>
            setOptions((value) => ({ ...value, maxCopies: event.target.valueAsNumber }))} /></label>
      </section>
      {error && <p className="notice error" role="alert">{error}</p>}
      {note && <p className="notice success" role="status">{note}</p>}
      <button className="button primary justify-self-start" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
    </form>
  </>;
}

export function ShopQr() {
  const { data, refresh } = useOwner();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  if (!data.shop) return <ShopSetup />;
  if (!data.qrUrl) return <section className="panel stack">
        <h1>My QR Code</h1><p className="notice" role="status">Set a public URL to share your QR code.</p>
    {data.qrOutdated && <p>Re-download your QR codes after setting the public URL and replace printed copies.</p>}
  </section>;

  async function rotate() {
    setBusy(true); setError(''); setNote('');
    try {
      await api('/api/owner/qr', 'POST', {});
      await refresh();
      setConfirm(false);
      setNote('New QR code generated.');
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  async function downloadQr(format: 'png' | 'svg') {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/owner/qr?format=' + format + '&download=1', { cache: 'no-store' });
      if (!response.ok) throw new Error('Could not download the QR code. Try again.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'printbridge-qr.' + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      await refresh();
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(data.qrUrl || ''); setNote('Customer link copied.'); }
    catch { setError('Copy the customer link from the field.'); }
  }

  return <>
    <div className="page-heading"><h1>My QR Code</h1><p>Display this code where customers can scan it to send documents.</p></div>
    {data.qrOutdated && <p className="notice" role="status">
      The public URL changed or an older download has no recorded URL. Re-download your QR codes and replace printed copies.
    </p>}
    <div className="panel qr-layout">
      <div className="qr-frame"><img key={data.shop.qrVersion} src="/api/owner/qr?format=png" width="208" height="208" alt="QR code for the customer upload page" /></div>
      <div className="stack">
        <h2><QrCode size={21} aria-hidden /> {data.shop.name}</h2>
        <label>Customer upload link<input readOnly value={data.qrUrl} /></label>
        <div className="button-row">
          <button className="button" onClick={copyLink}><Link2 size={17} />Copy link</button>
          <button className="button primary" onClick={() => downloadQr('png')} disabled={busy}><Download size={17} />PNG</button>
          <button className="button" onClick={() => downloadQr('svg')} disabled={busy}><Download size={17} />SVG</button>
        </div>
        {confirm ? <div className="notice stack">
          <p>Regenerating invalidates the current QR code and customer link immediately.</p>
          <div className="button-row"><button className="button danger" onClick={rotate} disabled={busy}>Regenerate QR code</button>
            <button className="button" onClick={() => setConfirm(false)} disabled={busy}>Keep current code</button></div>
        </div> : <button className="button justify-self-start" onClick={() => setConfirm(true)}><RotateCw size={16} />Regenerate QR code</button>}
        {error && <p className="notice error" role="alert">{error}</p>}
        {note && <p className="notice success" role="status">{note}</p>}
      </div>
    </div>
  </>;
}

export function Profile() {
  const { data, refresh } = useOwner();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setStatus('');
    const name = new FormData(event.currentTarget).get('name');
    try { await api('/api/owner', 'PATCH', { name }); await refresh(); setStatus('Profile saved.'); }
    catch (issue) { setStatus(message(issue)); }
    finally { setBusy(false); }
  }

  return <>
    <div className="page-heading"><h1>Profile</h1><p>Manage your owner profile.</p></div>
    <form className="panel stack narrow-panel" onSubmit={save}>
      <label>Name<input name="name" required maxLength={100} defaultValue={data.profile.name} /></label>
      <label>Email<input value={data.profile.email} readOnly /></label>
      {status && <p role="status" className="notice">{status}</p>}
      <button className="button primary justify-self-start" disabled={busy}>Save profile</button>
    </form>
  </>;
}
