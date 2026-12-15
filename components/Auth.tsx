import React, { useState } from 'react';
import PublicApplication from './PublicApplication';
import Logo from './Logo';
import { api } from '../services/api';

interface AuthProps { onSession: (s: any) => void; note?: string }

const Auth: React.FC<AuthProps> = ({ onSession, note }) => {
  const [view, setView] = useState<'login' | 'apply'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const r = await api.post<any>('/auth/login', { email: email.trim().toLowerCase(), password });
    if (r.data?.token) return onSession(r.data);
    setBusy(false);
    setError(r.code === 'invalid_credentials' ? 'That email and password do not match. Check both and try again.' : r.error || 'Sign in did not work. Try again.');
  };
  if (view === 'apply') return <PublicApplication onBack={() => setView('login')} onSession={onSession} />;

  return (
    <div className="h-dvh overflow-y-auto grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] grid-rows-[auto_1fr] lg:grid-rows-1 bg-white">
      <div className="relative overflow-hidden ocean px-6 py-5 sm:px-10 lg:p-12 flex flex-col justify-between">
        <div className="flex items-center gap-3"><Logo className="h-11 w-auto" /><span className="font-display font-semibold text-3xl leading-none">AMINI</span></div>
        <Logo className="hidden lg:block absolute -right-24 top-1/2 -translate-y-1/2 h-[34rem] w-auto opacity-[0.12]" />
        <div className="hidden lg:block max-w-md relative">
          <p className="font-display font-semibold text-[2.5rem] leading-[1.1]">Know who is on post, at every site.</p>
          <p className="text-lg mt-3">Guards, shifts, incidents and equipment for security companies.</p>
        </div>
      </div>
      <main className="flex items-start lg:items-center justify-center px-6 py-8 sm:px-10">
        <div className="w-full max-w-sm">
          <h1 className="text-[1.75rem]">Sign in</h1>
          {note && !error && <p role="status" className="mt-4 px-4 py-3 rounded-lg bg-blue-50 border border-blue-200">{note}</p>}
          {error && <p role="alert" className="mt-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900">{error}</p>}
          <form className="mt-5 space-y-4" onSubmit={submit}>
            <label className="block"><span className="field-label">Email</span><input type="email" autoComplete="username" required className="field min-h-11!" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label className="block"><span className="field-label">Password</span><input type={show ? 'text' : 'password'} autoComplete="current-password" required className="field min-h-11!" value={password} onChange={e => setPassword(e.target.value)} /></label>
            <label className="flex items-center gap-2 min-h-8"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={show} onChange={e => setShow(e.target.checked)} />Show password</label>
            <button type="submit" disabled={busy} className="btn btn-primary w-full min-h-11!">{busy ? 'Signing in' : 'Sign in'}</button>
          </form>
          <p className="mt-4 text-[15px] text-slate-600">Forgot your password? Ask your company's HR or administrator to set a new one.</p>
          <div className="mt-7 pt-6 border-t border-slate-200">
            <p className="text-slate-700 mb-3">Looking for work as a guard?</p>
            <button type="button" onClick={() => setView('apply')} className="btn btn-secondary w-full min-h-11!">Create a guard account</button>
          </div>
        </div>
      </main>
    </div>
  );
};
export default Auth;
