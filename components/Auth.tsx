
import React, { useEffect, useRef, useState } from 'react';
import { UserRole, Guard, Profile, ApplicationStatus } from '../types';
import PublicApplication from './PublicApplication';
import { ShieldCheck } from 'lucide-react';
import { api } from '../services/api';

interface AuthProps {
  onLogin: (user: Profile | Guard) => void;
  onPublicSubmit: (data: any) => void;
  guards: Guard[];
  profiles: Profile[];
  onShowGuardApplication?: () => void;
}

const Auth: React.FC<AuthProps> = ({ onLogin, onPublicSubmit, guards, profiles, onShowGuardApplication }) => {
  const [view, setView] = useState<'login' | 'apply'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSucceeded, setHasSucceeded] = useState(false);
  const loginAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (loginAbortRef.current) {
        try { loginAbortRef.current.abort(); } catch { }
        loginAbortRef.current = null;
      }
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (isSubmitting) return;
    if (loginAbortRef.current) {
      try { loginAbortRef.current.abort(); } catch { }
      loginAbortRef.current = null;
    }

    // Normalize email (trim and lowercase for comparison)
    // Note: Passwords should NOT be trimmed - compare exactly as entered
    const normalizedEmail = email.trim().toLowerCase();
    setIsSubmitting(true);

    try {
      const controller = new AbortController();
      loginAbortRef.current = controller;
      const result = await api.post<{ token: string, user: any }>('/api/auth/login', { email: normalizedEmail, password }, { signal: controller.signal });
      if (result.error || !result.data) {
        const msg = String(result.error || 'Invalid email or password');
        setError(/network/i.test(msg) ? 'Could not reach the server. Check your connection and try again.' : msg.toLowerCase().includes('canceled') ? 'Request canceled. Please try again.' : 'Invalid email or password');
      } else {
        const { token, user } = result.data;
        localStorage.setItem('amini_auth_token', token);
        localStorage.setItem('token', token); // Ensure both keys are synced
        setIsSubmitting(false);
        setHasSucceeded(true); 
        setTimeout(() => {
          onLogin(user);
          loginAbortRef.current = null;
        }, 800); // Soothe the redirect
        return;
      }
    } catch (err) {
      const msg = String(err?.message || '');
      setError(msg.toLowerCase().includes('abort') ? 'Request canceled. Please try again.' : 'Invalid email or password');
    } finally {
      setIsSubmitting(false);
      loginAbortRef.current = null;
    }

  };





  if (view === 'apply') {
    return <PublicApplication onBack={() => setView('login')} onSubmit={onPublicSubmit} />;
  }

  const handleSignIn = () => {
    try {
      const fullNameEl = document.getElementById('login_full_name') as HTMLInputElement | null;
      const nidaEl = document.getElementById('login_nida') as HTMLInputElement | null;
      const payload = {
        full_name: fullNameEl?.value || '',
        nida_number: nidaEl?.value || ''
      };
      if ((payload.full_name && payload.full_name.trim()) || (payload.nida_number && String(payload.nida_number).trim())) {
        localStorage.setItem('amini_pending_guard', JSON.stringify(payload));
      }
    } catch { }
  };

  const apply = onShowGuardApplication && typeof window !== 'undefined' && window.innerWidth >= 1024 ? onShowGuardApplication : () => setView('apply');

  return (
    <div className="h-dvh overflow-y-auto grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] grid-rows-[auto_1fr] lg:grid-rows-1 bg-white">
      <div className="relative overflow-hidden bg-ink text-white px-6 py-6 sm:px-10 lg:p-12 flex flex-col justify-between">
        <div className="flex items-center gap-3"><ShieldCheck className="w-8 h-8 text-hivis" aria-hidden="true" /><span className="font-display font-semibold text-3xl leading-none">AMINI</span></div>
        {/* A night-duty board: one block per post, the lit ones on duty. */}
        <div aria-hidden="true" className="hidden lg:grid grid-cols-8 gap-2 my-10 max-w-md">
          {Array.from({ length: 48 }, (_, i) => <span key={i} className={`aspect-square rounded-[5px] ${[10, 29, 44].includes(i) ? 'bg-hivis' : i % 7 === 3 || i % 11 === 6 ? 'bg-white/6' : 'bg-primary'}`} />)}
        </div>
        <div className="hidden lg:block max-w-md">
          <p className="font-display font-semibold text-[2.5rem] leading-[1.1]">Know who is on post, at every site.</p>
          <p className="text-slate-200 text-lg mt-3">Guards, rosters, incidents and equipment for security companies.</p>
        </div>
      </div>

      <main className="flex items-start lg:items-center justify-center px-6 py-8 sm:px-10">
        <div className="w-full max-w-sm">
          <h1 className="text-[1.75rem]">Sign in</h1>
          {hasSucceeded && <p role="status" className="mt-4 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">Signed in. Opening your workspace.</p>}
          {error && !hasSucceeded && !isSubmitting && <p role="alert" className="mt-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900">{error === 'Invalid email or password' ? 'That email and password do not match. Check both and try again.' : error}</p>}
          <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
            <label className="block"><span className="field-label">Email</span><input type="email" autoComplete="username" required className="field min-h-11!" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label className="block"><span className="field-label">Password</span><input type="password" autoComplete="current-password" required className="field min-h-11!" value={password} onChange={e => setPassword(e.target.value)} /></label>
            <button type="submit" onClick={handleSignIn} disabled={isSubmitting} className="btn btn-primary w-full min-h-11!">{isSubmitting ? 'Signing in' : 'Sign in'}</button>
          </form>
          <div className="mt-8 pt-6 border-t border-slate-200">
            <p className="text-slate-700 mb-3">Looking for work as a guard?</p>
            <button type="button" onClick={apply} className="btn btn-secondary w-full min-h-11!">Create a guard account</button>
          </div>
        </div>
      </main>
    </div>
  );
};

export default Auth;
