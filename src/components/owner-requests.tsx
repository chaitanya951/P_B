'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ClipboardList, Download, Eye, FileText, Volume2, VolumeX } from 'lucide-react';
import { api, message } from '@/lib/client';
import { isWord } from '@/lib/uploads';
import { sizeLabel } from '@/lib/browser-upload';
import type { Group, OwnerRequest, RequestDetails, RequestFile, Status } from '@/lib/requests';
import { useShopUpdates, type ShopUpdate } from '@/hooks/use-shop-updates';
import { preferenceSummary } from './customer-review';
import { displayDate, History, StatusPill } from './tracking';
import { useOwner } from './owner-shell';
import { ShopSetup } from './shop-views';
import { en } from '@/lib/i18n/en';

export function RequestList({ group }: { group: Group }) {
  const { data } = useOwner();
  if (!data.shop) return <ShopSetup />;
  return <RequestRows key={group} group={group} />;
}

function RequestRows({ group }: { group: Group }) {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<OwnerRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [size, setSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sound, setSound] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const context = useRef<AudioContext | undefined>(undefined);
  const known = useRef(new Set<string>());
  const ready = useRef(false);
  const loadingNow = useRef(false);

  function play() {
    const audio = context.current;
    if (!audio || audio.state !== 'running') return;
    const wave = audio.createOscillator();
    const volume = audio.createGain();
    wave.frequency.value = 660;
    wave.connect(volume).connect(audio.destination);
    volume.gain.setValueAtTime(.11, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .32);
    wave.start();
    wave.stop(audio.currentTime + .34);
  }

  function register(event: ShopUpdate) {
    if (group !== 'incoming' || !ready.current || event.status !== 'submitted' || known.current.has(event.id)) return;
    known.current.add(event.id);
    setNewCount((count) => count + 1);
    if (sound) play();
  }

  const load = useCallback(async () => {
    if (loadingNow.current) return;
    loadingNow.current = true;
    try {
      const result = await api<{ requests: OwnerRequest[]; total: number; pageSize: number }>(
        '/api/owner/requests?group=' + group + '&page=' + page
      );
      if (group === 'incoming' && page === 1) {
        for (const row of result.requests) {
          if (ready.current && row.status === 'submitted' && !known.current.has(row.id)) {
            setNewCount((count) => count + 1);
            if (sound) play();
          }
          known.current.add(row.id);
        }
        ready.current = true;
      }
      setRows(result.requests); setTotal(result.total); setSize(result.pageSize); setError('');
    } catch (issue) { setError(message(issue)); }
    finally { setLoading(false); loadingNow.current = false; }
  }, [group, page, sound]);
  useEffect(() => { void load(); }, [load]);
  useShopUpdates(load, register);
  useEffect(() => () => { if (context.current) void context.current.close(); }, []);

  async function toggleSound() {
    try {
      const audio = context.current ?? new AudioContext();
      context.current = audio;
      if (sound) await audio.suspend();
      else await audio.resume();
      setSound(!sound);
    } catch { setError('Sound is unavailable in this browser.'); }
  }

  return <>
    <div className="page-heading"><h1>{en.requestGroups[group][0]}</h1><p>{en.requestGroups[group][1]}</p></div>
    {group === 'incoming' && <div className="button-row mb-4"><button className="button" type="button" onClick={toggleSound} aria-pressed={sound}>
      {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}{sound ? 'Sound on' : 'Enable sound'}
    </button>{newCount > 0 && <p className="notice success" role="status">{newCount} new {newCount === 1 ? 'request' : 'requests'}</p>}</div>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {loading ? <p role="status">Loading requests…</p> : rows.length ? <section className="panel request-list">
      {rows.map((row) => <Link className="request-row" href={'/owner/request/' + row.id} key={row.id}>
        <span className="shop-pin"><FileText size={18} /></span>
        <span className="request-name"><strong>{row.customer_name}</strong><small>{row.file_count} {row.file_count === 1 ? 'file' : 'files'} · {displayDate(row.created_at)}</small></span>
        <StatusPill status={row.status} /><ArrowRight size={17} aria-hidden />
      </Link>)}
    </section> : !error && <div className="panel empty"><ClipboardList size={31} /><h2>No requests here yet</h2></div>}
    {total > size && <div className="button-row mt-4"><button className="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.ceil(total / size)}</span>
      <button className="button" disabled={page * size >= total || loading} onClick={() => setPage(page + 1)}>Next</button></div>}
  </>;
}

function FileCard({ document, id }: { document: RequestFile; id: string }) {
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);

  async function open(access: 'preview' | 'download') {
    setBusy(true); setNotice('');
    try {
      const { url } = await api<{ url: string }>('/api/owner/requests/' + id + '/files/' + document.id, 'POST', { access });
      if (access === 'download') window.location.assign(url);
      else setPreview(url);
    } catch (issue) { setNotice(message(issue)); }
    finally { setBusy(false); }
  }

  return <li className="option-card stack">
    <div className="file-card-head"><FileText size={22} /><div className="file-title">
      <strong>{document.original_name}</strong><small>{sizeLabel(document.size)}{document.page_count ? ' · ' + document.page_count + (document.page_count === 1 ? ' page' : ' pages') : ''}</small></div>
    </div>
    <p className="muted text-sm">{preferenceSummary(document.print_options)}</p>
    {document.print_options.instructions && <p className="preserve text-sm">{document.print_options.instructions}</p>}
    <div className="button-row">{!isWord(document.mime_type) && <button className="button" disabled={busy} onClick={() => open('preview')}><Eye size={17} />Preview</button>}
      <button className="button" disabled={busy} onClick={() => open('download')}><Download size={17} />Download</button></div>
    {notice && <p role="alert" className="notice error">{notice}</p>}
    {preview && <div className="stack">
      {document.mime_type.startsWith('image/') ? <img src={preview} className="document-preview" alt={document.original_name} />
        : <iframe src={preview} className="pdf-preview" title={'Preview of ' + document.original_name} referrerPolicy="no-referrer" />}
      <div className="button-row"><a href={preview} className="text-link" target="_blank" rel="noopener noreferrer">Open preview in a new tab</a>
        <button className="button" onClick={() => setPreview('')}>Close preview</button></div>
    </div>}
  </li>;
}

export function OwnerRequestDetail({ id }: { id: string }) {
  const [data, setData] = useState<RequestDetails>();
  const [error, setError] = useState('');
  const [changeError, setChangeError] = useState('');
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api<RequestDetails>('/api/owner/requests/' + id)); setError(''); }
    catch (issue) { setError(message(issue)); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useShopUpdates(load);

  async function change(status: Status) {
    setBusy(true); setChangeError('');
    try {
      await api('/api/owner/requests/' + id + '/status', 'PATCH', { status, ...(status === 'rejected' ? { note: reason } : {}) });
      setReject(false);
    } catch (issue) { setChangeError(message(issue)); }
    finally { await load(); setBusy(false); }
  }

  if (!data) return <p role={error ? 'alert' : 'status'}>{error || 'Loading request…'}</p>;
  const actions = {
    submitted: ['viewed', 'Mark as viewed'], viewed: ['printing', 'Start printing'],
    printing: ['ready', 'Mark ready for pickup'], ready: ['completed', 'Complete request']
  } as const;
  const next = actions[data.request.status as keyof typeof actions];
  const group = next ? ['submitted', 'viewed'].includes(data.request.status) ? 'incoming' : 'active' : 'completed';
  return <>
    <Link className="text-link" href={'/owner/requests/' + group}>Back to requests</Link>
    <div className="page-heading mt-4"><h1 className="break-anywhere">{data.request.customer_name}</h1>
      <p>Submitted {displayDate(data.request.created_at)}</p></div>
    <div className="stack">
      <section className="panel stack"><h2>Request details</h2><div><StatusPill status={data.request.status} /></div>
        {data.request.customer_mobile && <p>Mobile · {data.request.customer_mobile}</p>}
        {data.request.instructions && <p className="preserve">{data.request.instructions}</p>}
        {next && !reject && <div className="button-row">
          <button className="button primary" disabled={busy} onClick={() => change(next[0])}>{next[1]}</button>
          <button className="button danger" disabled={busy} onClick={() => setReject(true)}>Reject request</button>
        </div>}
        {next && reject && <div className="notice stack">
          <label>Reason <small>Optional. Customers can see this on their tracking page.</small>
            <textarea maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <div className="button-row"><button className="button danger" disabled={busy} onClick={() => change('rejected')}>Confirm rejection</button>
            <button className="button" disabled={busy} onClick={() => setReject(false)}>Keep request</button></div>
        </div>}
        {(changeError || error) && <p className="notice error" role="alert">{changeError || error}</p>}
      </section>
      <section className="panel stack"><h2>Documents · {data.request.file_count}</h2>
        {data.files.length ? <ul className="file-list">{data.files.map((file) =>
          <FileCard key={file.id} id={id} document={file} />)}</ul> : <p className="muted">The documents have expired.</p>}
      </section>
      <section className="panel stack"><h2>Status history</h2><History events={data.events} /></section>
    </div>
  </>;
}
