'use client';
/** Utilitaires côté navigateur : appels API, téléchargements, formatage. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatMoney, toCents } from './money';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public details?: any) {
    super(message);
  }
}

export async function api<T = any>(url: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(url, {
    method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'),
    headers: opts.form ? undefined : opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && (data?.code === 'AUTH' || data?.code === 'MFA') && typeof window !== 'undefined' && !location.pathname.startsWith('/login')) {
      location.href = '/login?expired=1';
    }
    throw new ApiError(data?.error ?? `Erreur ${res.status}`, res.status, data?.code, data?.details);
  }
  return data as T;
}

/** Télécharge un fichier renvoyé par l'API (export, justificatif…). */
export async function download(url: string, body?: unknown, open = false) {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(j.error ?? `Erreur ${res.status}`, res.status);
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') ?? '';
  const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? cd.match(/filename="([^"]+)"/)?.[1] ?? 'fichier');
  const href = URL.createObjectURL(blob);
  if (open) {
    window.open(href, '_blank', 'noopener');
  } else {
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
  return blob;
}

export function useApi<T = any>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!url) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(url);
      if (n === seq.current) { setData(d); setError(null); }
    } catch (e: any) {
      if (n === seq.current) setError(e.message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

export function fmt(v: string | number | bigint | null | undefined, cur?: string, opts?: { sign?: boolean; decimals?: boolean }) {
  if (v === null || v === undefined || v === '') return '—';
  try {
    return formatMoney(typeof v === 'bigint' ? v : toCents(v as any), cur, opts);
  } catch {
    return String(v);
  }
}

export function isNeg(v: string | number | null | undefined) {
  return v !== null && v !== undefined && String(v).trim().startsWith('-');
}

export function qs(o: Record<string, unknown>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v)) v.forEach((x) => x && p.append(k, String(x)));
    else if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function nowInput(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
