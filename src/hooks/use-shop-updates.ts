'use client';

import { createClient } from '@supabase/supabase-js';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client';
import { publicSupabase } from '@/lib/config';
import { statusSchema, type Status } from '@/lib/requests';
import { uuid } from '@/lib/model';

export type ShopUpdate = { id: string; status: Status };

export function useShopUpdates(refresh: () => void, update?: (data: ShopUpdate) => void) {
  const callbacks = useRef({ refresh, update });
  const [live, setLive] = useState(false);
  useEffect(() => { callbacks.current = { refresh, update }; }, [refresh, update]);

  useEffect(() => {
    let active = true;
    let connected = false;
    let lastPoll = 0;
    const visible = () => { if (!document.hidden) callbacks.current.refresh(); };
    document.addEventListener('visibilitychange', visible);
    const interval = window.setInterval(() => {
      const time = Date.now();
      if (!document.hidden && time - lastPoll >= (connected ? 30_000 : 6000)) {
        lastPoll = time;
        callbacks.current.refresh();
      }
    }, 3000);
    const registration = api<{ accessToken: string; topic: string }>('/api/owner/realtime');
    const client = createClient(publicSupabase.url, publicSupabase.key, {
      accessToken: async () => (await api<{ accessToken: string }>('/api/owner/realtime')).accessToken
    });
    registration.then(async ({ accessToken, topic }) => {
      if (!active) return;
      await client.realtime.setAuth(accessToken);
      if (!active) return;
      client.channel(topic, { config: { private: true } })
        .on('broadcast', { event: 'request_changed' }, ({ payload }) => {
          if (!active) return;
          const id = uuid.safeParse(payload?.id);
          const status = statusSchema.safeParse(payload?.status);
          if (id.success && status.success) callbacks.current.update?.({ id: id.data, status: status.data });
          callbacks.current.refresh();
        }).subscribe((status) => {
          if (!active) return;
          connected = status === 'SUBSCRIBED';
          setLive(connected);
          if (connected) callbacks.current.refresh();
        });
    }).catch(() => {});
    const authRefresh = window.setInterval(() => {
      void client.realtime.setAuth().catch(() => { connected = false; setLive(false); });
    }, 240_000);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', visible);
      window.clearInterval(interval); window.clearInterval(authRefresh);
      void client.removeAllChannels();
    };
  }, []);
  return live;
}
