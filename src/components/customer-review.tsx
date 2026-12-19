'use client';

import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, CopyCheck, Send } from 'lucide-react';
import { api, message } from '@/lib/client';
import { customerDetails, initialPreferences, validPreferences, type CustomerDetails, type Preferences } from '@/lib/requests';
import type { PublicShop } from '@/lib/shop';
import { Turnstile } from './turnstile';

type Document = { id: string; name: string; pages: number | null };

function Options({ value, shop, document, change, apply }: {
  value: Preferences; shop: PublicShop; document: Document;
  change: (value: Preferences) => void; apply: () => void;
}) {
  const { options } = shop;
  return <fieldset className="option-card stack">
    <legend>{document.name}</legend>
    {document.pages && <p className="muted text-sm">{document.pages} {document.pages === 1 ? 'page' : 'pages'}</p>}
    <div className="field-grid">
      {options.colour && <label>Colour mode<select value={value.colour} onChange={(e) =>
        change({ ...value, colour: e.target.value as Preferences['colour'] })}><option value="bw">Black & white</option><option value="colour">Colour</option></select></label>}
      <label>Copies<input type="number" min={1} max={options.maxCopies} required
        value={Number.isNaN(value.copies) ? '' : value.copies} onChange={(e) => change({ ...value, copies: e.target.valueAsNumber })} /></label>
      <label>Paper size<select value={value.paper} onChange={(e) =>
        change({ ...value, paper: e.target.value as Preferences['paper'] })}>{options.paperSizes.map((size) => <option key={size}>{size}</option>)}</select></label>
      {options.duplex && <label>Sides<select value={value.sides} onChange={(e) =>
        change({ ...value, sides: e.target.value as Preferences['sides'] })}><option value="single">Single-sided</option><option value="double">Double-sided</option></select></label>}
      <label>Page range<input placeholder="All pages" maxLength={160} value={value.pages} onChange={(e) => change({ ...value, pages: e.target.value })} /><small>For example, 1, 3–5. Enter ranges with a hyphen.</small></label>
      <label>Orientation<select value={value.orientation} onChange={(e) =>
        change({ ...value, orientation: e.target.value as Preferences['orientation'] })}>
        <option value="auto">Auto</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
    </div>
    <div className="checkbox-grid">
      {options.binding && <label><input type="checkbox" checked={value.binding} onChange={(e) => change({ ...value, binding: e.target.checked })} />Binding</label>}
      {options.lamination && <label><input type="checkbox" checked={value.lamination} onChange={(e) => change({ ...value, lamination: e.target.checked })} />Lamination</label>}
    </div>
    <label>File instructions <small>Optional</small><textarea maxLength={1000} value={value.instructions} onChange={(e) => change({ ...value, instructions: e.target.value })} /></label>
    <button type="button" className="button justify-self-start" onClick={apply}><CopyCheck size={17} />Apply to all files</button>
  </fieldset>;
}

export function CustomerReview({ shop, slug, token, documents, eligible, review, setReview, complete }: {
  shop: PublicShop; slug: string; token: string; documents: Document[]; eligible: boolean; review: boolean;
  setReview: (state: boolean) => void; complete: (link: string) => void;
}) {
  const [details, setDetails] = useState<CustomerDetails>({ name: '', mobile: '', instructions: '' });
  const [values, setValues] = useState<Record<string, Preferences>>({});
  const [error, setError] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const prefs = (id: string) => values[id] ?? initialPreferences(shop.options);

  function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (!eligible || !documents.length) return;
    if (!customerDetails.safeParse(details).success) {
      setError('Enter your name and check the optional phone number.');
      return;
    }
    const invalid = documents.find(({ id, pages }) => !validPreferences(prefs(id), shop.options, pages));
    if (invalid) { setError('Check the options and page range for ' + invalid.name + '.'); return; }
    setReview(true);
    window.scrollTo({ top: 0 });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const { tracking } = await api<{ tracking: string }>('/api/public/shops/' + slug + '/submit', 'POST', {
        token, captcha, customer: details, files: documents.map(({ id }) => ({ id, options: prefs(id) }))
      });
      try { localStorage.setItem('printbridge:' + slug, tracking); } catch {}
      complete(tracking);
      window.scrollTo({ top: 0 });
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); setCaptcha(''); setRevision((value) => value + 1); }
  }

  if (review) return <form className="panel stack" onSubmit={submit}>
    <h2><CheckCircle2 size={19} />Review your request</h2>
    <dl className="review-details"><dt>Name</dt><dd>{details.name}</dd>
      {details.mobile && <><dt>Mobile</dt><dd>{details.mobile}</dd></>}
      {details.instructions && <><dt>Instructions</dt><dd className="preserve">{details.instructions}</dd></>}
    </dl>
    <ul className="file-list">{documents.map(({ id, name }) => <li className="option-card stack" key={id}>
      <strong className="break-anywhere">{name}</strong>
      <p className="muted text-sm">{preferenceSummary(prefs(id))}</p>
      {prefs(id).instructions && <p className="preserve text-sm">{prefs(id).instructions}</p>}
    </li>)}</ul>
    <Turnstile onToken={setCaptcha} revision={revision} />
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="button-row"><button type="button" className="button" disabled={busy} onClick={() => { setReview(false); setError(''); setCaptcha(''); }}><ArrowLeft size={16} />Edit request</button>
      <button className="button primary" disabled={busy || !captcha || !eligible}>{busy ? 'Submitting…' : 'Submit request'}<Send size={16} /></button></div>
  </form>;

  return <form className="stack" onSubmit={next}>
    <section className="panel stack"><h2>Your details</h2><div className="field-grid">
      <label>Name<input name="name" autoComplete="name" value={details.name} maxLength={100} required onChange={(e) => setDetails({ ...details, name: e.target.value })} /></label>
      <label>Mobile number <small>Optional</small><input name="mobile" type="tel" autoComplete="tel" value={details.mobile} maxLength={24} onChange={(e) => setDetails({ ...details, mobile: e.target.value })} /></label>
    </div><label>Request instructions <small>Optional</small><textarea maxLength={1000} value={details.instructions} onChange={(e) => setDetails({ ...details, instructions: e.target.value })} /></label></section>
    {documents.length > 0 && <section className="panel stack"><h2>Print preferences</h2>
      {documents.map((document) => <Options key={document.id} shop={shop} document={document} value={prefs(document.id)}
        change={(value) => setValues((previous) => ({ ...previous, [document.id]: value }))}
        apply={() => setValues(Object.fromEntries(documents.map(({ id }) => [id, prefs(document.id)])))} />)}</section>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <button className="button primary justify-self-start" disabled={!eligible}>Review request <ArrowRight size={16} /></button>
  </form>;
}

export function preferenceSummary(value: Preferences) {
  return [
    value.copies + (value.copies === 1 ? ' copy' : ' copies'), value.paper,
    value.colour === 'colour' ? 'Colour' : 'Black & white', value.sides === 'single' ? 'Single-sided' : 'Double-sided',
    value.pages ? 'Pages ' + value.pages : 'All pages',
    value.orientation !== 'auto' ? value.orientation : null, value.binding ? 'Binding' : null,
    value.lamination ? 'Lamination' : null
  ].filter(Boolean).join(' · ');
}

