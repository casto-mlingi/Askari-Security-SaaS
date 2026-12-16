import React, { useState } from 'react';
import PublicApplication from './PublicApplication';
import Logo from './Logo';
import { api } from '../services/api';

interface AuthProps { onSession: (s: any) => void; note?: string }

const Auth: React.FC<AuthProps> = ({ onSession, note }) => {
  const [view, setView] = useState<'login' | 'apply' | 'forgot'>('login');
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

  const reset = view === 'forgot';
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
          {reset ? <Forgot email={email} onBack={() => setView('login')} onDone={(e, p) => { setEmail(e); setPassword(p); setView('login'); setError(''); }} /> : <>
          <h1 className="text-[1.75rem]">Sign in</h1>
          {note && !error && <p role="status" className="mt-4 px-4 py-3 rounded-lg bg-blue-50 border border-blue-200">{note}</p>}
          {error && <p role="alert" className="mt-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900">{error}</p>}
          <form className="mt-5 space-y-4" onSubmit={submit}>
            <label className="block"><span className="field-label">Email</span><input type="email" autoComplete="username" required className="field min-h-11!" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label className="block"><span className="field-label">Password</span><input type={show ? 'text' : 'password'} autoComplete="current-password" required className="field min-h-11!" value={password} onChange={e => setPassword(e.target.value)} /></label>
            <label className="flex items-center gap-2 min-h-8"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={show} onChange={e => setShow(e.target.checked)} />Show password</label>
            <button type="submit" disabled={busy} className="btn btn-primary w-full min-h-11!">{busy ? 'Signing in' : 'Sign in'}</button>
          </form>
          <button type="button" className="btn btn-ghost mt-2 -ml-3" onClick={() => { setError(''); setView('forgot'); }}>Forgot your password?</button>
          <div className="mt-7 pt-6 border-t border-slate-200">
            <p className="text-slate-700 mb-3">Looking for work as a guard?</p>
            <button type="button" onClick={() => setView('apply')} className="btn btn-secondary w-full min-h-11!">Create a guard account</button>
          </div></>}
        </div>
      </main>
    </div>
  );
};

const Forgot: React.FC<{ email: string; onBack: () => void; onDone: (email: string, password: string) => void }> = ({ email: typed, onBack, onDone }) => {
  const [email, setEmail] = useState(typed);
  const [step, setStep] = useState<'ask' | 'code' | 'told'>('ask');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    const r = step === 'ask' ? await api.post<any>('/auth/forgot', { email }) : await api.post<any>('/auth/reset', { email, code, new_password: password });
    setBusy(false);
    if (!r.data) return setError(r.error || 'That did not work. Try again.');
    if (step === 'code') return onDone(email, password);
    setStep(r.data.by_code ? 'code' : 'told');
  };
  return <>
    <h1 className="text-[1.75rem]">{step === 'told' ? 'Your HR has been told' : 'Set a new password'}</h1>
    {error && <p role="alert" className="mt-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900">{error}</p>}
    {step === 'told' ? <p className="mt-3 text-slate-700">If {email} has an account, your HR or administrator can now see that you need a new password. They will set one and give it to you.</p> : <form className="mt-5 space-y-4" onSubmit={run}>
      {step === 'ask' ? <label className="block"><span className="field-label">The email you sign in with</span><input type="email" autoComplete="username" required autoFocus className="field min-h-11!" value={email} onChange={e => setEmail(e.target.value)} /></label> : <>
        <p className="text-slate-700">If {email} has an account, a 6-digit code is on its way by SMS or email. It works for 15 minutes.</p>
        <label className="block"><span className="field-label">Code</span><input required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="field min-h-11! tabular-nums" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label>
        <label className="block"><span className="field-label">New password, at least 8 characters</span><input type="password" required minLength={8} autoComplete="new-password" className="field min-h-11!" value={password} onChange={e => setPassword(e.target.value)} /></label></>}
      <button type="submit" disabled={busy} className="btn btn-primary w-full min-h-11!">{busy ? 'Working' : step === 'ask' ? 'Continue' : 'Save new password'}</button>
    </form>}
    <button type="button" className="btn btn-ghost mt-3 -ml-3" onClick={onBack}>Back to sign in</button>
  </>;
};
export default Auth;
