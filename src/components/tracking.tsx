'use client';

import { useEffect, useState } from 'react';
import { CircleCheck, Clock3 } from 'lucide-react';
import { statusNames, terminalStatus, type Status, type Tracking } from '@/lib/requests';
import type { RealtimeClient } from '@supabase/realtime-js';
import { publicSupabase } from '@/lib/config';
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
    let active = true;
    let pending = false;
    let stopped = false;
    let connected = false;
    let client: RealtimeClient | undefined;
    let lastPoll = 0;
    let refreshTimer: number | undefined;

    async function refresh() {
      if (!active || pending || stopped || document.hidden) return;
      pending = true;
      lastPoll = Date.now();
      try {
        const result = await api<Tracking & { topic: string }>('/api/public/track', 'POST', { token });
        if (!active) return;
        setData(result);
        setError('');
        stopped = terminalStatus(result.status);
        if (stopped) client?.disconnect();
        else if (!client) void connect(result.topic).catch(() => {});
      } catch (issue) {
        if (active) setError(message(issue));
        if (issue instanceof ApiError && issue.status === 404) {
          stopped = true;
          client?.disconnect();
        }
      } finally {
        pending = false;
      }
    }

    function invalidate() {
      if (!active || stopped || refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        if (pending) invalidate();
        else void refresh();
      }, Math.max(75, 500 - (Date.now() - lastPoll)));
    }

    async function connect(topic: string) {
      const { RealtimeClient } = await import('@supabase/realtime-js');
      if (!active || stopped || client) return;
      const url = new URL('/realtime/v1', publicSupabase.url);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      client = new RealtimeClient(url.href, { params: { apikey: publicSupabase.key } });
      // The opaque channel carries invalidation only. The server verifies each status read.
      client.channel(topic).on('broadcast', { event: 'changed' }, invalidate).subscribe((status) => {
        connected = status === 'SUBSCRIBED';
      });
    }

    void refresh();
    const timer = window.setInterval(() => {
      if (Date.now() - lastPoll >= (connected ? 15_000 : 3000)) void refresh();
    }, 3000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      client?.disconnect();
      window.clearTimeout(refreshTimer);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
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
