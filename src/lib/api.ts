/** Utilitaires des routes API : session, droits, atomicité, protection CSRF et sérialisation. */
import { NextRequest, NextResponse } from 'next/server';
import { getDb, Queryable } from './db';
import { AppError, Permission, bigintReplacer } from './services/core';
import { COOKIE, resolveSession, SessionInfo } from './services/auth';
import { autoBackup } from './services/backup';

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new NextResponse(JSON.stringify(data, bigintReplacer), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

export function clientIp(req: NextRequest): string {
  return (req.headers.get('x-forwarded-for')?.split(',')[0] || req.headers.get('x-real-ip') || 'local').trim();
}

function checkOrigin(req: NextRequest) {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.get('origin');
  if (!origin) return; // requêtes non navigateur (scripts) : cookie SameSite=Strict obligatoire
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  try {
    if (new URL(origin).host !== host) throw new AppError('Origine de la requête refusée', 403);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('Origine de la requête refusée', 403);
  }
}

export function errorResponse(e: unknown) {
  if (e instanceof AppError) return json({ error: e.message, code: e.code, details: e.details }, e.status);
  const msg = (e as Error)?.message ?? String(e);
  // Erreurs d'intégrité remontées par PostgreSQL
  if (/déséquilibrées|Suppression interdite|ajout seul/.test(msg)) return json({ error: msg }, 409);
  console.error('[CashPilot] Erreur serveur :', e);
  return json({ error: 'Erreur interne du serveur. Aucune donnée n’a été modifiée.' }, 500);
}

let lastBackupCheck = 0;

/**
 * Exécute un gestionnaire authentifié. Les requêtes de modification s'exécutent
 * dans une transaction SQL unique (tout ou rien).
 */
export async function withAuth(req: NextRequest, perm: Permission, fn: (q: Queryable, s: SessionInfo) => Promise<unknown>, opts: { mutate?: boolean } = {}) {
  try {
    checkOrigin(req);
    const db = await getDb();
    const s = await resolveSession(db, req.cookies.get(COOKIE)?.value, clientIp(req));
    if (!s.ctx.perms.includes(perm)) throw new AppError("Vous n'avez pas les droits nécessaires pour cette action", 403);
    if (Date.now() - lastBackupCheck > 3600_000) {
      lastBackupCheck = Date.now();
      autoBackup(db).catch((err) => console.error('[CashPilot] Sauvegarde automatique échouée', err));
    }
    const mutate = opts.mutate ?? req.method !== 'GET';
    const result = mutate ? await db.tx((q) => fn(q, s)) : await fn(db, s);
    if (result instanceof Response) return result;
    return json(result ?? { ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function body<T = any>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new AppError('Requête invalide (JSON attendu)');
  }
}

export function qp(req: NextRequest) {
  const u = new URL(req.url);
  const g = (k: string) => u.searchParams.get(k) || undefined;
  return { g, all: (k: string) => u.searchParams.getAll(k).filter(Boolean) };
}

export function sessionCookie(token: string, maxAgeSec: number) {
  const secure = process.env.ENFORCE_HTTPS === 'true' || process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

export function fileResponse(data: Buffer | string, filename: string, mime: string, inline = false) {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Length': String(buf.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename.replace(/[^\w.\-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
