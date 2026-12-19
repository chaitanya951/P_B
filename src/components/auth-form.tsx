'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ArrowUpRight, FileText, QrCode } from 'lucide-react';
import { Brand } from './brand';
import { Turnstile } from './turnstile';
import { api, message } from '@/lib/client';
import { en } from '@/lib/i18n/en';

type Action = 'login' | 'register' | 'forgot' | 'reset';

export function AuthForm({ action, expired = false }: { action: Action; expired?: boolean }) {
  const [captcha, setCaptcha] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(expired ? 'This email link has expired. Request a fresh link.' : '');
  const [title, subtitle, button] = en.auth[action];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    const input = {
      register: { action: 'register', email, password, name: String(form.get('name') ?? ''), captcha },
      login: { action: 'login', email, password, captcha },
      forgot: { action: 'forgot', email, captcha },
      reset: { action: 'reset', password }
    }[action];
    try {
      const data = await api<{ next?: string; message?: string }>('/api/auth', 'POST', input);
      if (data.next) window.location.assign(data.next);
      if (data.message) setNotice(data.message);
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); setCaptcha(''); setRevision((old) => old + 1); }
  }

  return <main className="auth-layout">
    <section className="auth-hero">
      <Brand />
      <div className="hero-content">
        <span className="hero-label">FOR PRINT SHOP OWNERS</span>
        <h2>From scan<br />to print.</h2>
        <p>Give customers one QR code to send their files. Manage every print job from your shop dashboard.</p>
        <div className="hero-art" aria-hidden>
          <div className="hero-tile tile-file"><FileText size={62} /><i /><i /></div>
          <div className="hero-tile tile-qr"><QrCode size={82} /></div>
        </div>
      </div>
      <span className="hero-footer">PrintBridge · Owner portal</span>
    </section>
    <section className="auth-side">
      <div className="auth-panel">
        <div className="auth-mobile-brand"><Brand /></div>
        <h1>{title}</h1><p className="muted">{subtitle}</p>
        <form onSubmit={submit} className="stack">
          {action === 'register' && <label>Your name<input name="name" autoComplete="name" maxLength={100} required /></label>}
          {action !== 'reset' && <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" maxLength={254} required /></label>}
          {action !== 'forgot' && <label>Password<input name="password" type="password" autoComplete={action === 'login' ? 'current-password' : 'new-password'}
            minLength={action === 'login' ? 1 : 12} maxLength={128}
            pattern={action === 'login' ? undefined : '(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{12,128}'}
            title={action === 'login' ? undefined : '12 or more characters with uppercase, lowercase and a number.'} required />
            {action !== 'login' && <small>12 or more characters with uppercase, lowercase and a number.</small>}</label>}
          {action === 'login' && <Link className="text-link self-end" href="/owner/forgot-password">Forgot password?</Link>}
          {action !== 'reset' && <Turnstile onToken={setCaptcha} revision={revision} />}
          {error && <div className="notice error" role="alert">{error}</div>}
          {notice && <div className="notice success" role="status">{notice}</div>}
          <button className="button primary" disabled={busy || (action !== 'reset' && !captcha)}>{busy ? 'Please wait…' : button}<ArrowUpRight size={17} /></button>
        </form>
        <div className="auth-alt">{action === 'login'
          ? <>New to PrintBridge? <Link className="text-link" href="/owner/register">Create an account</Link></>
          : <Link className="text-link" href="/owner/login">Back to sign in</Link>}</div>
      </div>
    </section>
  </main>;
}
