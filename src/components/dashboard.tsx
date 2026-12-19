'use client';

import Link from 'next/link';
import { ArrowUpRight, BellRing, CheckCheck, ClipboardList, QrCode, Store } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, message } from '@/lib/client';
import type { Group } from '@/lib/requests';
import { useShopUpdates } from '@/hooks/use-shop-updates';
import { useOwner } from './owner-shell';
import { ShopSetup } from './shop-views';

const sections = [
  { group: 'incoming', label: 'Incoming requests', icon: BellRing },
  { group: 'active', label: 'Active requests', icon: ClipboardList },
  { group: 'completed', label: 'Completed requests', icon: CheckCheck }
] as const;

function Overview() {
  const [counts, setCounts] = useState<Partial<Record<Group, number>>>({});
  const [error, setError] = useState('');
  async function refresh() {
    try { setCounts(await api<Record<Group, number>>('/api/owner/summary')); setError(''); }
    catch (issue) { setError(message(issue)); }
  }
  useEffect(() => { void refresh(); }, []);
  useShopUpdates(refresh);

  return <>
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="stats-grid">{sections.map(({ group, label, icon: Icon }) =>
      <Link className="panel dashboard-tile stat-tile" href={'/owner/requests/' + group} key={group}>
        <div className="stat-top"><span className="shop-pin"><Icon size={20} /></span><ArrowUpRight size={17} /></div>
        <strong>{counts[group] ?? '–'}</strong><span>{label}</span>
      </Link>)}</div>
  </>;
}

export function Dashboard() {
  const { data } = useOwner();
  return <>
    <div className="page-heading"><h1>Shop Dashboard</h1><p>Welcome, {data.profile.name}.</p></div>
    {data.shop ? <div className="stack">
      <Overview />
      <div className="dashboard-grid">
        <section className="panel dashboard-tile"><Store /><h2>{data.shop.name}</h2><p>{data.shop.address}</p>
          <Link className="text-link" href="/owner/settings">Shop settings <ArrowUpRight size={15} /></Link></section>
        <section className="panel dashboard-tile"><QrCode /><h2>Your customer QR code</h2>
          <Link className="text-link" href="/owner/qr">View QR code <ArrowUpRight size={15} /></Link></section>
      </div>
    </div> : <ShopSetup />}
  </>;
}
