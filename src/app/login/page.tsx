'use client';
import { useEffect, useState } from 'react';
import { ShieldCheck, Lock } from 'lucide-react';
import { api } from '@/lib/client';
import { Spinner } from '@/components/ui';

export default function LoginPage() {
  const [mode, setMode] = useState<'loading' | 'setup' | 'login' | 'mfa'>('loading');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [name, setName] = useState('');
  const [wsName, setWsName] = useState('Espace principal');
  const [withDemo, setWithDemo] = useState(true);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(location.search).get('expired')) setInfo('Votre session a expiré ou a été verrouillée. Veuillez vous reconnecter.');
    api('/api/auth/setup').then((r: any) => setMode(r.setupNeeded ? 'setup' : 'login')).catch(() => setMode('login'));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      if (mode === 'setup') {
        if (password !== password2) throw new Error('Les mots de passe ne correspondent pas');
        await api('/api/auth/setup', { body: { email, password, full_name: name, workspace_name: wsName, with_demo: withDemo } });
        const r: any = await api('/api/auth/login', { body: { email, password } });
        if (!r.mfaRequired) location.href = '/';
      } else if (mode === 'login') {
        const r: any = await api('/api/auth/login', { body: { email, password } });
        if (r.mfaRequired) setMode('mfa');
        else location.href = '/';
      } else if (mode === 'mfa') {
        await api('/api/auth/mfa', { body: { code } });
        location.href = '/';
      }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 p-4">
      <div className="mb-6 flex items-center gap-3 text-white">
        <img src="/icon.svg" alt="" className="h-12 w-12" />
        <div>
          <div className="text-2xl font-bold tracking-tight">CashPilot</div>
          <div className="text-xs uppercase tracking-[0.25em] text-gold-300">Gestion de trésorerie</div>
        </div>
      </div>
      <form onSubmit={submit} className="card w-full max-w-md p-6">
        {mode === 'loading' && <div className="flex justify-center py-8"><Spinner /></div>}
        {mode === 'setup' && (
          <>
            <h1 className="text-lg font-semibold text-navy-900 dark:text-white">Initialisation de l’application</h1>
            <p className="mb-4 text-sm muted">Créez le compte administrateur. Un espace réel vide et un espace de démonstration distinct (scénario de test des 15 et 16 décembre 2026) seront créés.</p>
            <div className="space-y-3">
              <input className="input" placeholder="Nom complet" value={name} onChange={(e) => setName(e.target.value)} required />
              <input className="input" type="email" placeholder="Adresse e-mail" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
              <input className="input" type="password" placeholder="Mot de passe (10 caractères min., lettres et chiffres)" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" />
              <input className="input" type="password" placeholder="Confirmer le mot de passe" value={password2} onChange={(e) => setPassword2(e.target.value)} required autoComplete="new-password" />
              <input className="input" placeholder="Nom de l’espace réel" value={wsName} onChange={(e) => setWsName(e.target.value)} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={withDemo} onChange={(e) => setWithDemo(e.target.checked)} /> Créer l’espace de démonstration</label>
            </div>
          </>
        )}
        {mode === 'login' && (
          <>
            <h1 className="mb-4 flex items-center gap-2 text-lg font-semibold text-navy-900 dark:text-white"><Lock className="h-5 w-5 text-gold-500" /> Connexion sécurisée</h1>
            <div className="space-y-3">
              <input className="input" type="email" placeholder="Adresse e-mail" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" />
              <input className="input" type="password" placeholder="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
            </div>
          </>
        )}
        {mode === 'mfa' && (
          <>
            <h1 className="mb-2 flex items-center gap-2 text-lg font-semibold text-navy-900 dark:text-white"><ShieldCheck className="h-5 w-5 text-emerald-600" /> Double authentification</h1>
            <p className="mb-4 text-sm muted">Saisissez le code à 6 chiffres affiché par votre application d’authentification.</p>
            <input className="input text-center text-2xl tracking-[0.5em]" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus autoComplete="one-time-code" />
          </>
        )}
        {info && !err && <p className="mt-3 rounded-lg bg-navy-50 px-3 py-2 text-sm text-navy-800 dark:bg-navy-800 dark:text-navy-100">{info}</p>}
        {err && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{err}</p>}
        {mode !== 'loading' && (
          <button className="btn-primary mt-5 w-full" disabled={busy}>{busy && <Spinner />}{mode === 'setup' ? 'Créer le compte administrateur' : mode === 'mfa' ? 'Vérifier' : 'Se connecter'}</button>
        )}
        <p className="mt-4 text-center text-xs muted">Connexion chiffrée en production (HTTPS) · Verrouillage automatique après inactivité · 5 tentatives maximum</p>
      </form>
    </div>
  );
}
