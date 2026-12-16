'use client';
import { useCallback, useEffect, useRef, useState, ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard, PlusCircle, ListOrdered, Wallet, Landmark, HandCoins, Paperclip, Scale, FileBarChart, History, Settings,
  Eye, EyeOff, Moon, Sun, LogOut, Lock, Bell, Menu, X, ChevronDown, FlaskConical,
} from 'lucide-react';
import { api } from '@/lib/client';
import { AppContext, Me, Spinner, useToasts, Badge } from './ui';

export const NAV = [
  { href: '/', label: 'Tableau de bord', icon: LayoutDashboard },
  { href: '/nouvelle-operation', label: 'Nouvelle opération', icon: PlusCircle },
  { href: '/journal', label: 'Journal des transactions', icon: ListOrdered },
  { href: '/caisses', label: 'Gestion des caisses', icon: Wallet },
  { href: '/banques', label: 'Comptes bancaires', icon: Landmark },
  { href: '/prets', label: 'Prêts et créances', icon: HandCoins },
  { href: '/justificatifs', label: 'Justificatifs', icon: Paperclip },
  { href: '/rapprochement', label: 'Rapprochement de caisse', icon: Scale },
  { href: '/rapports', label: 'Rapports financiers', icon: FileBarChart },
  { href: '/historique', label: 'Historique et archives', icon: History },
  { href: '/parametres', label: 'Paramètres', icon: Settings },
];

const ROLE_LABELS: Record<string, string> = { admin: 'Administrateur', gestionnaire: 'Gestionnaire de caisse', validateur: 'Validateur', lecture: 'Consultation' };

export default function AppShell({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [hidden, setHidden] = useState(false);
  const [dark, setDark] = useState(false);
  const [locked, setLocked] = useState(false);
  const [menu, setMenu] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [alertCount, setAlertCount] = useState(0);
  const { toast, view } = useToasts();
  const pathname = usePathname();
  const router = useRouter();
  const lastActivity = useRef(Date.now());

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api<Me>('/api/auth/me'));
    } catch { /* redirection gérée par api() */ }
  }, []);

  useEffect(() => {
    refreshMe();
    setHidden(localStorage.getItem('cp-hidden') === '1');
    setDark(document.documentElement.classList.contains('dark'));
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, [refreshMe]);

  useEffect(() => {
    if (!me) return;
    api('/api/alerts').then((r: any) => setAlertCount(r.alerts.length)).catch(() => {});
  }, [me, pathname]);

  // Verrouillage automatique après inactivité
  useEffect(() => {
    if (!me) return;
    const mark = () => (lastActivity.current = Date.now());
    const evts = ['mousemove', 'keydown', 'touchstart', 'scroll', 'click'];
    evts.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const t = setInterval(() => {
      if (!locked && Date.now() - lastActivity.current > (me.auto_lock_minutes || 5) * 60_000) setLocked(true);
    }, 10_000);
    return () => { evts.forEach((e) => window.removeEventListener(e, mark)); clearInterval(t); };
  }, [me, locked]);

  useEffect(() => setMenu(false), [pathname]);

  const toggleHidden = () => setHidden((h) => { localStorage.setItem('cp-hidden', h ? '0' : '1'); return !h; });
  const toggleDark = () => {
    const d = !dark;
    setDark(d);
    document.documentElement.classList.toggle('dark', d);
    localStorage.setItem('cp-theme', d ? 'dark' : 'light');
  };
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login';
  };
  const switchWs = async (id: string) => {
    await api('/api/auth/workspace', { body: { workspace_id: id } });
    setWsOpen(false);
    await refreshMe();
    router.refresh();
    location.reload();
  };

  if (!me) return <div className="flex min-h-screen items-center justify-center text-slate-500"><Spinner className="mr-2" /> Chargement sécurisé…</div>;

  const can = (p: string) => me.perms.includes(p);
  const nav = (
    <nav className="space-y-0.5">
      {NAV.map((n) => {
        const active = n.href === '/' ? pathname === '/' : pathname.startsWith(n.href);
        return (
          <Link key={n.href} href={n.href} className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${active ? 'bg-white/10 text-white' : 'text-navy-100 hover:bg-white/5 hover:text-white'}`}>
            <n.icon className={`h-4 w-4 ${active ? 'text-gold-300' : ''}`} />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <AppContext.Provider value={{ me, hidden, toggleHidden, toast, can, refreshMe }}>
      {view}
      <div className="flex min-h-screen">
        {/* Barre latérale */}
        <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-navy-900 px-3 py-4 transition-transform dark:bg-navy-950 lg:translate-x-0 ${menu ? 'translate-x-0' : '-translate-x-full'} no-print`}>
          <div className="mb-5 flex items-center justify-between px-2">
            <Link href="/" className="flex items-center gap-2">
              <img src="/icon.svg" alt="" className="h-8 w-8" />
              <div>
                <div className="font-bold tracking-tight text-white">CashPilot</div>
                <div className="text-[10px] uppercase tracking-widest text-gold-300">Trésorerie</div>
              </div>
            </Link>
            <button className="text-white lg:hidden" onClick={() => setMenu(false)} aria-label="Fermer le menu"><X className="h-5 w-5" /></button>
          </div>
          <Link href="/nouvelle-operation" className="btn-gold mb-4 w-full"><PlusCircle className="h-4 w-4" /> Nouvelle opération</Link>
          <div className="flex-1 overflow-y-auto">{nav}</div>
          <div className="mt-3 border-t border-white/10 pt-3 text-xs text-navy-200">
            <div className="truncate font-medium text-white">{me.user.full_name}</div>
            <div>{ROLE_LABELS[me.role] ?? me.role}</div>
          </div>
        </aside>
        {menu && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMenu(false)} />}

        <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
          {/* Barre supérieure */}
          <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-3 py-2 backdrop-blur dark:border-navy-800 dark:bg-navy-900/90 sm:px-5 no-print">
            <button className="btn-ghost btn-sm lg:hidden" onClick={() => setMenu(true)} aria-label="Menu"><Menu className="h-5 w-5" /></button>
            <div className="relative">
              <button className="btn-ghost btn-sm max-w-[34vw] sm:max-w-xs" onClick={() => setWsOpen((o) => !o)}>
                {me.workspace.is_demo && <FlaskConical className="h-4 w-4 text-orange-500" />}
                <span className="truncate font-semibold">{me.workspace.name}</span>
                <ChevronDown className="h-4 w-4" />
              </button>
              {wsOpen && (
                <div className="card absolute left-0 top-10 z-50 w-72 p-1">
                  <div className="px-3 py-2 text-xs font-medium uppercase text-slate-500">Espaces de travail</div>
                  {me.workspaces.map((w) => (
                    <button key={w.id} onClick={() => switchWs(w.id)} className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-navy-800 ${w.id === me.workspace.id ? 'font-semibold text-navy-800 dark:text-white' : ''}`}>
                      <span className="truncate">{w.name}</span>
                      {w.is_demo ? <Badge color="orange">Démo</Badge> : <Badge color="blue">Réel</Badge>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {me.workspace.is_demo && <Badge color="orange" className="hidden sm:inline-flex">Données de démonstration</Badge>}
            <div className="ml-auto flex shrink-0 items-center gap-0 sm:gap-1">
              <button className="btn-ghost btn-sm" onClick={toggleHidden} title={hidden ? 'Afficher les montants' : 'Masquer les montants'}>
                {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}<span className="hidden md:inline">{hidden ? 'Montants masqués' : 'Masquer'}</span>
              </button>
              <Link href="/?alerts=1" className="btn-ghost btn-sm relative" title="Alertes">
                <Bell className="h-4 w-4" />
                {alertCount > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-orange-500 px-1.5 text-[10px] font-bold text-white">{alertCount}</span>}
              </Link>
              <button className="btn-ghost btn-sm" onClick={toggleDark} title="Mode clair / sombre">{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
              <button className="btn-ghost btn-sm" onClick={() => setLocked(true)} title="Verrouiller"><Lock className="h-4 w-4" /></button>
              <button className="btn-ghost btn-sm" onClick={logout} title="Se déconnecter"><LogOut className="h-4 w-4" /></button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-4 pb-28 sm:px-5 lg:pb-8">{children}</main>
        </div>
      </div>

      {/* Bouton permanent mobile */}
      {pathname !== '/nouvelle-operation' && (
        <Link href="/nouvelle-operation" className="fixed bottom-5 right-5 z-30 flex items-center gap-2 rounded-full bg-gold-500 px-5 py-3.5 font-semibold text-navy-950 shadow-xl ring-4 ring-white/60 dark:ring-navy-950/60 lg:hidden no-print" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
          <PlusCircle className="h-5 w-5" /> Nouvelle opération
        </Link>
      )}

      {locked && <LockScreen me={me} onUnlock={() => { lastActivity.current = Date.now(); setLocked(false); }} />}
    </AppContext.Provider>
  );
}

function LockScreen({ me, onUnlock }: { me: Me; onUnlock: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-navy-950/95 p-4 backdrop-blur">
      <form className="card w-full max-w-sm p-6" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('');
        try { await api('/api/auth/unlock', { body: { password: pw } }); setPw(''); onUnlock(); } catch (er: any) { setErr(er.message); } finally { setBusy(false); }
      }}>
        <div className="mb-4 flex items-center gap-3"><Lock className="h-6 w-6 text-gold-500" /><div><div className="font-semibold">Session verrouillée</div><div className="text-sm muted">{me.user.full_name}</div></div></div>
        <input type="password" className="input" placeholder="Mot de passe" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="current-password" />
        {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        <button className="btn-primary mt-4 w-full" disabled={busy || !pw}>{busy && <Spinner />} Déverrouiller</button>
        <button type="button" className="btn-ghost mt-2 w-full" onClick={async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); location.href = '/login'; }}>Se déconnecter</button>
      </form>
    </div>
  );
}
