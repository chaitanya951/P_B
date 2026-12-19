'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';

type Widget = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
};

declare global {
  interface Window { turnstile?: Widget }
}

export function Turnstile({ onToken, revision = 0 }: { onToken: (token: string) => void; revision?: number }) {
  const element = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  useEffect(() => { callback.current = onToken; }, [onToken]);
  useEffect(() => {
    const api = window.turnstile;
    if (!ready || !api || !key || !element.current) return;
    const id = api.render(element.current, {
      sitekey: key,
      callback: (token: string) => callback.current(token),
      'expired-callback': () => callback.current(''),
      'error-callback': () => { callback.current(''); setFailed(true); },
      size: 'flexible'
    });
    return () => api.remove(id);
  }, [key, ready, revision]);

  return <div>
    <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
      onReady={() => setReady(true)} onError={() => setFailed(true)} />
    <div ref={element} />
    {(!key || failed) && <p role="alert">Verification is unavailable. Refresh to try again.</p>}
  </div>;
}
