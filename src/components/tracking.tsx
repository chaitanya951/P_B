'use client';

import { useEffect, useState } from 'react';
import { CircleCheck, Clock3 } from 'lucide-react';
import { statusNames, terminalStatus, type Status, type Tracking } from '@/lib/requests';
import { api, ApiError, message } from '@/lib/client';
import { CustomerShell } from './customer-shell';

export const displayDate = (value: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export function StatusPill({ status }: { status: Status }) {
  return <span className={'request-status status-' + status}><span />{statusNames[status]}</span>;
}

export function History({ events }: { events: Tracking['events'] }) {
  return <ol className="history">
    {events.map((event, i) => <li key={event.created_at + event.status + i}>
      <CircleCheck size={18} aria-hidden /><div><strong>{statusNames[event.status]}</strong>
        <time dateTime={event.created_at}>{displayDate(event.created_at)}</time>
        {event.note && <p className="preserve">{event.note}</p>}
      </div>
    </li>)}
  </ol>;
}

export function TrackRequest({ token }: { token: string }) {
  const [data, setData] = useState<Tracking>();
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (busy) return;
    const abort = new AbortController();
    let pending = false;
    let stopped = false;
    let streaming = false;
    let connecting = false;
    let retry: number | undefined;

    function accept(result: Tracking) {
      if (abort.signal.aborted) return;
      setData(result);
      setError('');
      stopped = terminalStatus(result.status);
    }

    async function poll() {
      if (document.hidden || pending || stopped || streaming) return;
      pending = true;
      try {
        const result = await api<Tracking>('/api/public/track', 'POST', { token });
        if (!streaming && !stopped) accept(result);
      } catch (issue) {
        if (!abort.signal.aborted && !streaming) setError(message(issue));
        if (issue instanceof ApiError && issue.status === 404) stopped = true;
      } finally { pending = false; }
    }

    async function connect() {
      if (stopped || abort.signal.aborted || document.hidden || connecting) return;
      connecting = true;
      try {
        const result = await fetch('/api/public/track/live', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }), signal: abort.signal, cache: 'no-store'
        });
        if (!result.ok || !result.body) return;
        const decoder = new TextDecoder();
        let buffer = '';
        const reader = result.body.getReader();
        try {
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            let end = buffer.indexOf('\n');
            while (end >= 0) {
              const line = buffer.slice(0, end);
              buffer = buffer.slice(end + 1);
              streaming = true;
              accept(JSON.parse(line) as Tracking);
              end = buffer.indexOf('\n');
            }
          }
        } finally {
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      } catch {
        // The polling timer keeps the status current during a stream interruption.
      } finally {
        streaming = false;
        connecting = false;
        if (!abort.signal.aborted && !stopped) {
          void poll();
          retry = window.setTimeout(connect, 3500);
        }
      }
    }

    void connect();
    void poll();
    const timer = window.setInterval(poll, 4000);
    function onVisibility() {
      if (document.hidden) return;
      window.clearTimeout(retry);
      void connect();
      void poll();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      abort.abort();
      window.clearTimeout(retry);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [token, busy]);


  async function cancel() {
    setBusy(true);
    try {
      setData(await api<Tracking>('/api/public/track', 'PATCH', { token }));
      setError('');
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); setConfirm(false); }
  }
  return <CustomerShell>
    <div className="page-heading"><h1>Track your request</h1><p>See where your print request is in the queue.</p></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {data ? <>
      <section className="panel stack"><h2><Clock3 size={19} /> Current status</h2>
        <div role="status"><StatusPill status={data.status} /></div>
        <p className="muted">Sent {displayDate(data.created_at)}</p>
        {['submitted','viewed'].includes(data.status) && (confirm
          ? <div className="notice stack"><p>Cancel this print request?</p>
            <div className="button-row">
              <button className="button danger" onClick={cancel} disabled={busy}>Confirm cancellation</button>
              <button className="button" onClick={() => setConfirm(false)} disabled={busy}>Keep request</button>
            </div>
          </div> : <button className="button danger justify-self-start" onClick={() => setConfirm(true)}>Cancel request</button>)}
      </section>
      <section className="panel stack"><h2>Status history</h2><History events={data.events} /></section>
    </> : !error && <p role="status">Loading request…</p>}
  </CustomerShell>;
}
