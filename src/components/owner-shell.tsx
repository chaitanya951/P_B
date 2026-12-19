'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BellRing, CheckCheck, ClipboardList, House, LogOut, QrCode, Settings, UserRound } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Brand } from './brand';
import { api, ApiError, message } from '@/lib/client';
import type { Shop } from '@/lib/shop';

export type OwnerData = { profile: { name: string; email: string }; shop: Shop | null; qrUrl: string | null; qrOutdated: boolean };
const OwnerContext = createContext<{ data: OwnerData; refresh: () => Promise<void> } | null>(null);

export function useOwner() {
  const context = useContext(OwnerContext);
  if (!context) throw new Error('Owner context is missing');
  return context;
}

const nav = [
  { label: 'Dashboard', path: '/owner/dashboard', icon: House },
  { label: 'Incoming', path: '/owner/requests/incoming', icon: BellRing },
  { label: 'Active', path: '/owner/requests/active', icon: ClipboardList },
  { label: 'Completed', path: '/owner/requests/completed', icon: CheckCheck },
  { label: 'My QR Code', path: '/owner/qr', icon: QrCode },
  { label: 'Shop Settings', path: '/owner/settings', icon: Settings },
  { label: 'Profile', path: '/owner/profile', icon: UserRound }
];

export function OwnerShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [data, setData] = useState<OwnerData>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setData(await api<OwnerData>('/api/owner'));
      setError('');
    } catch (issue) {
      if (issue instanceof ApiError && issue.status === 401) window.location.replace('/owner/login');
      else setError(message(issue));
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function logout() {
    try { await api('/api/auth', 'POST', { action: 'logout' }); window.location.replace('/owner/login'); }
    catch (issue) { setError(message(issue)); }
  }

  async function toggle() {
    if (!data?.shop) return;
    setBusy(true);
    try {
      await api('/api/owner/shop', 'PATCH', { online: !data.shop.online });
      await refresh();
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  if (!data) return <main className="loading-page"><Brand /><p role="status">{error || 'Opening your shop…'}</p>
    {error && <button className="button" onClick={refresh}>Try again</button>}</main>;

  return <OwnerContext.Provider value={{ data, refresh }}>
    <div className="owner-layout">
      <aside className="owner-nav">
        <Link href="/owner/dashboard" aria-label="PrintBridge dashboard"><Brand /></Link>
        <nav aria-label="Owner navigation">
          {nav.map(({ label, path: href, icon: Icon }) => <Link href={href} key={href}
            aria-current={path === href ? 'page' : undefined}><Icon size={18} aria-hidden />{label}</Link>)}
        </nav>
        <button className="signout" onClick={logout}><LogOut size={17} aria-hidden /> Sign out</button>
      </aside>
      <div className="owner-main">
        <header className="owner-header">
          <span>{data.shop?.name || 'Your print shop'}</span>
          {data.shop && <button className={'status-toggle ' + (data.shop.online ? 'online' : '')}
            onClick={toggle} disabled={busy} aria-label={data.shop.online ? 'Set shop offline' : 'Set shop online'}>
            <span />{data.shop.online ? 'Online' : 'Offline'}</button>}
        </header>
        <main className="owner-content">
          {error && <p className="notice error" role="alert">{error}</p>}
          {children}
        </main>
      </div>
    </div>
  </OwnerContext.Provider>;
}
