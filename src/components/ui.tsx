'use client';
import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { X, Loader2, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { fmt, isNeg } from '@/lib/client';

// ---------------- Contexte applicatif ----------------
export interface Me {
  user: { id: string; email: string; full_name: string; totp_enabled: boolean };
  workspace: { id: string; name: string; is_demo: boolean; reference_currency: string };
  role: string;
  perms: string[];
  workspaces: { id: string; name: string; is_demo: boolean; role_code: string }[];
  today: string;
  auto_lock_minutes: number;
}

interface AppCtx {
  me: Me | null;
  hidden: boolean;
  toggleHidden: () => void;
  toast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  can: (p: string) => boolean;
  refreshMe: () => Promise<void>;
}
export const AppContext = createContext<AppCtx>({ me: null, hidden: false, toggleHidden: () => {}, toast: () => {}, can: () => false, refreshMe: async () => {} });
export const useApp = () => useContext(AppContext);

// ---------------- Montants (respectent le mode confidentiel) ----------------
export function Amount({ v, cur, sign, colored, className = '', decimals }: { v: string | number | bigint | null | undefined; cur?: string; sign?: boolean; colored?: boolean | 'in' | 'out'; className?: string; decimals?: boolean }) {
  const { hidden } = useApp();
  if (hidden) return <span className={`tracking-widest text-slate-400 ${className}`}>••••••</span>;
  const s = typeof v === 'bigint' ? String(v) : String(v ?? '');
  const neg = isNeg(s);
  const color = colored === 'in' ? 'pos' : colored === 'out' ? 'neg' : colored ? (neg ? 'neg' : s && s !== '0' && s !== '0.00' ? 'pos' : '') : '';
  return <span className={`tabular-nums ${color} ${className}`}>{fmt(v as any, cur, { sign, decimals })}</span>;
}

// ---------------- Éléments ----------------
export function Card({ children, className = '', title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-navy-800">
          <h2 className="text-sm font-semibold text-navy-900 dark:text-white">{title}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Field({ label, children, hint, className = '' }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

const BADGE: Record<string, string> = {
  green: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-500',
  red: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400',
  orange: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-400',
  blue: 'bg-navy-100 text-navy-700 dark:bg-navy-700/50 dark:text-navy-100',
  gold: 'bg-gold-100 text-gold-700 dark:bg-gold-500/20 dark:text-gold-300',
  grey: 'bg-slate-100 text-slate-600 dark:bg-navy-800 dark:text-slate-300',
};
export function Badge({ children, color = 'grey', className = '' }: { children: ReactNode; color?: keyof typeof BADGE | string; className?: string }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[color] ?? BADGE.grey} ${className}`}>{children}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const m: Record<string, [string, string]> = { valide: ['Validée', 'green'], en_attente: ['En attente', 'orange'], annulee: ['Annulée', 'grey'] };
  const [l, c] = m[status] ?? [status, 'grey'];
  return <Badge color={c}>{l}</Badge>;
}

export function JustifBadge({ status }: { status: string }) {
  const m: Record<string, [string, string]> = { justifie: ['Justifié', 'green'], partiel: ['Partiel', 'orange'], non_justifie: ['Non justifié', 'red'], en_attente: ['À valider', 'orange'] };
  const [l, c] = m[status] ?? [status, 'grey'];
  return <Badge color={c}>{l}</Badge>;
}

export function Spinner({ className = '' }: { className?: string }) {
  return <Loader2 className={`h-4 w-4 animate-spin ${className}`} />;
}

export function Loading({ label = 'Chargement…' }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 p-10 text-sm text-slate-500"><Spinner /> {label}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-navy-700">{children}</div>;
}

export function ErrorBox({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><div>{children}</div></div>;
}

export function InfoBox({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'ok' }) {
  const c = tone === 'warn' ? 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300' : tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300' : 'border-navy-200 bg-navy-50 text-navy-800 dark:border-navy-700 dark:bg-navy-800/40 dark:text-navy-100';
  return <div className={`rounded-lg border px-3 py-2 text-sm ${c}`}>{children}</div>;
}

export function Modal({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean | 'xl'; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`card flex max-h-[95vh] w-full flex-col rounded-b-none sm:rounded-xl ${wide === 'xl' ? 'sm:max-w-6xl' : wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-navy-800">
          <h3 className="font-semibold text-navy-900 dark:text-white">{title}</h3>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Fermer"><X className="h-4 w-4" /></button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-4 py-3 dark:border-navy-800">{footer}</div>}
      </div>
    </div>
  );
}

/** Demande de confirmation avec motif obligatoire (annulation, modification, réouverture…). */
export function ReasonModal({ open, title, label = 'Motif', confirmLabel = 'Confirmer', danger, onClose, onConfirm, children }: { open: boolean; title: string; label?: string; confirmLabel?: string; danger?: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void>; children?: ReactNode }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setReason(''); setErr(null); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <button className="btn-outline" onClick={onClose}>Fermer</button>
      <button className={danger ? 'btn-danger' : 'btn-primary'} disabled={busy || reason.trim().length < 3} onClick={async () => {
        setBusy(true); setErr(null);
        try { await onConfirm(reason.trim()); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
      }}>{busy && <Spinner />}{confirmLabel}</button>
    </>}>
      <div className="space-y-3">
        {children}
        <Field label={`${label} (obligatoire)`}><textarea className="input min-h-[80px]" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}

// ---------------- Notifications ----------------
export function useToasts() {
  const [items, setItems] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const toast = useCallback((msg: string, kind: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  const view = (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-2 px-3 sm:items-end sm:pr-6">
      {items.map((t) => (
        <div key={t.id} className={`pointer-events-auto flex max-w-md items-start gap-2 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${t.kind === 'error' ? 'bg-red-600' : t.kind === 'info' ? 'bg-navy-800' : 'bg-emerald-600'}`}>
          {t.kind === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : t.kind === 'info' ? <Info className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>{t.msg}</span>
        </div>
      ))}
    </div>
  );
  return { toast, view };
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: ReactNode }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 dark:bg-navy-900">
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${value === t.key ? 'bg-white text-navy-900 shadow-sm dark:bg-navy-700 dark:text-white' : 'text-slate-600 hover:text-navy-800 dark:text-slate-300'}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="h1">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
