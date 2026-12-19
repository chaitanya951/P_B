import { ShieldCheck } from 'lucide-react';
import { Brand } from './brand';

export function CustomerShell({ children }: { children: React.ReactNode }) {
  return <div className="customer-shell">
    <header className="customer-header"><Brand /></header>
    <main className="customer-main">{children}</main>
    <footer className="customer-footer"><ShieldCheck size={16} aria-hidden /> Private document transfer</footer>
  </div>;
}
