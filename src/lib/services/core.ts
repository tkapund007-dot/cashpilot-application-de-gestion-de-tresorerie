import { Queryable, getDb } from '../db';
import { uuid } from '../security';
import { DEFAULT_BANKS, DEFAULT_CATEGORIES } from '../optypes';
import { todayLocal } from '../dates';
import { AccountInfo } from '../engine';

export type Permission = 'read' | 'write' | 'validate' | 'close' | 'reopen' | 'admin' | 'export';

export interface Ctx {
  userId: string;
  userName: string;
  workspaceId: string;
  role: string;
  perms: Permission[];
  ip?: string;
}

export class AppError extends Error {
  constructor(message: string, public status = 400, public code?: string, public details?: unknown) {
    super(message);
  }
}

export function requirePerm(ctx: Ctx, perm: Permission) {
  if (!ctx.perms.includes(perm)) throw new AppError("Vous n'avez pas les droits nécessaires pour cette action", 403);
}

export async function audit(q: Queryable, ctx: Partial<Ctx> & { workspaceId?: string | null }, entity: string, entityId: string | null, action: string, oldValue?: unknown, newValue?: unknown, reason?: string | null) {
  await q.query(
    `INSERT INTO audit_logs (workspace_id, user_id, user_name, entity, entity_id, action, old_value, new_value, reason, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [ctx.workspaceId ?? null, ctx.userId ?? null, ctx.userName ?? null, entity, entityId, action,
      oldValue === undefined ? null : JSON.stringify(oldValue, bigintReplacer),
      newValue === undefined ? null : JSON.stringify(newValue, bigintReplacer),
      reason ?? null, ctx.ip ?? null],
  );
}

export function bigintReplacer(_k: string, v: unknown) {
  return typeof v === 'bigint' ? v.toString() : v;
}

export const DEFAULT_SETTINGS = {
  require_validation: false,
  thresholds: {
    USD: { low_cash: '1000', large_expense: '5000', daily_ceiling: '50000' },
    CDF: { low_cash: '2000000', large_expense: '10000000', daily_ceiling: '100000000' },
    EUR: { low_cash: '1000', large_expense: '5000', daily_ceiling: '50000' },
  } as Record<string, { low_cash: string; large_expense: string; daily_ceiling: string }>,
  loan_due_days: 7,
  deposit_confirm_days: 3,
  justification_min: '0',
  auto_lock_minutes: 5,
  report: {
    header: 'CashPilot — Gestion de trésorerie',
    organisation: '',
    author: '',
    author_title: 'Assistant particulier',
    recipient: 'Monsieur le Directeur',
    footer: 'Document confidentiel — usage strictement interne',
    signature_label: "L'Assistant particulier",
    logo_data_url: '',
  },
  denominations: { CDF: [20000, 10000, 5000, 1000, 500, 200, 100, 50], EUR: [500, 200, 100, 50, 20, 10, 5, 2, 1] } as Record<string, number[]>,
};
export type Settings = typeof DEFAULT_SETTINGS;

export async function getSettings(q: Queryable, workspaceId: string): Promise<Settings> {
  const r = await q.query<{ settings: any }>('SELECT settings FROM workspaces WHERE id=$1', [workspaceId]);
  const s = r.rows[0]?.settings ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(s.thresholds ?? {}) },
    report: { ...DEFAULT_SETTINGS.report, ...(s.report ?? {}) },
    denominations: { ...DEFAULT_SETTINGS.denominations, ...(s.denominations ?? {}) },
  };
}

/** Crée un espace de travail avec ses paramètres par défaut. */
export async function createWorkspace(q: Queryable, name: string, isDemo: boolean, ownerId: string, opts: { openingDate?: string; withDefaultAccounts?: boolean } = {}) {
  const id = uuid();
  await q.query('INSERT INTO workspaces (id, name, is_demo, settings) VALUES ($1,$2,$3,$4)', [id, name, isDemo, JSON.stringify(DEFAULT_SETTINGS)]);
  await q.query('INSERT INTO workspace_members (workspace_id, user_id, role_code) VALUES ($1,$2,$3)', [id, ownerId, 'admin']);
  for (const c of DEFAULT_CATEGORIES) {
    const cid = uuid();
    await q.query('INSERT INTO categories (id, workspace_id, name, kind) VALUES ($1,$2,$3,$4)', [cid, id, c.name, c.kind]);
    for (const child of c.children ?? []) {
      await q.query('INSERT INTO categories (id, workspace_id, parent_id, name, kind) VALUES ($1,$2,$3,$4,$5)', [uuid(), id, cid, child, c.kind]);
    }
  }
  const openingDate = opts.openingDate ?? todayLocal();
  if (opts.withDefaultAccounts !== false) {
    for (const cur of ['USD', 'CDF', 'EUR']) {
      await q.query('INSERT INTO cash_accounts (id, workspace_id, name, currency, opening_balance, opening_date) VALUES ($1,$2,$3,$4,0,$5)', [uuid(), id, `Caisse principale ${cur}`, cur, openingDate]);
    }
  }
  return id;
}

export async function loadAccounts(q: Queryable, workspaceId: string): Promise<Map<string, AccountInfo & { name: string }>> {
  const m = new Map<string, AccountInfo & { name: string }>();
  const c = await q.query<any>('SELECT id, name, currency FROM cash_accounts WHERE workspace_id=$1', [workspaceId]);
  for (const r of c.rows) m.set(r.id, { id: r.id, kind: 'cash', currency: r.currency.trim(), name: r.name });
  const b = await q.query<any>('SELECT id, bank_name, account_label, currency, is_tracked FROM bank_accounts WHERE workspace_id=$1', [workspaceId]);
  for (const r of b.rows) m.set(r.id, { id: r.id, kind: 'bank', currency: r.currency.trim(), is_tracked: r.is_tracked, name: `${r.bank_name} — ${r.account_label}` });
  return m;
}

export async function withDb<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  const db = await getDb();
  return fn(db);
}

export { DEFAULT_BANKS };
