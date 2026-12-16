import { Queryable } from '../db';
import { Cents, fromCents, toCents } from '../money';
import { uuid, encryptText, maskAccountNumber } from '../security';
import { addDays, todayLocal } from '../dates';
import { AppError, Ctx, audit, requirePerm } from './core';
import { balancesBefore, rowDate } from './transactions';

// ---------------- Caisses ----------------
export async function listCashAccounts(q: Queryable, ws: string) {
  const r = await q.query<any>('SELECT * FROM cash_accounts WHERE workspace_id=$1 ORDER BY currency, name', [ws]);
  const bal = await balancesBefore(q, ws, 'cash', r.rows.map((x) => x.id), addDays(todayLocal(), 1));
  const pend = await q.query<any>(
    `SELECT e.account_ref, SUM(e.amount) AS s FROM transaction_entries e JOIN transactions t ON t.id=e.transaction_id
     WHERE e.workspace_id=$1 AND t.status='en_attente' AND e.account_kind='cash' GROUP BY e.account_ref`, [ws]);
  const pendMap = new Map(pend.rows.map((p) => [p.account_ref, p.s]));
  const last = await q.query<any>(`SELECT DISTINCT ON (cash_account_id) cash_account_id, closure_date, physical_balance, gap, status FROM cash_closures WHERE workspace_id=$1 AND status<>'reouverte' ORDER BY cash_account_id, closure_date DESC, validated_at DESC`, [ws]);
  const lastMap = new Map(last.rows.map((l) => [l.cash_account_id, l]));
  return r.rows.map((x) => ({
    ...x,
    currency: x.currency.trim(),
    balance: fromCents(bal.get(x.id) ?? 0n),
    pending_delta: pendMap.get(x.id) ?? '0',
    last_closure: lastMap.get(x.id) ?? null,
  }));
}

export async function saveCashAccount(q: Queryable, ctx: Ctx, p: { id?: string; name: string; currency: string; opening_balance: string; opening_date: string; is_active?: boolean }) {
  requirePerm(ctx, 'admin');
  if (!p.name?.trim()) throw new AppError('Le nom de la caisse est obligatoire');
  const cur = String(p.currency || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) throw new AppError('Devise invalide');
  const ob = fromCents(toCents(p.opening_balance || '0'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.opening_date || '')) throw new AppError("Date du solde initial invalide");
  if (p.id) {
    const old = (await q.query<any>('SELECT * FROM cash_accounts WHERE id=$1 AND workspace_id=$2', [p.id, ctx.workspaceId])).rows[0];
    if (!old) throw new AppError('Caisse introuvable', 404);
    const used = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transaction_entries WHERE account_ref=$1`, [p.id]);
    if (used.rows[0].n > 0 && old.currency.trim() !== cur) throw new AppError("La devise d'une caisse utilisée ne peut pas être modifiée");
    const closed = await q.query<any>(`SELECT COUNT(*)::int AS n FROM cash_closures WHERE cash_account_id=$1 AND status='validee'`, [p.id]);
    if (closed.rows[0].n > 0 && (toCents(old.opening_balance) !== toCents(ob) || String(old.opening_date) !== p.opening_date)) throw new AppError('Le solde initial ne peut plus être modifié : des clôtures sont validées (réouverture nécessaire)');
    await q.query('UPDATE cash_accounts SET name=$3, currency=$4, opening_balance=$5::numeric, opening_date=$6::date, is_active=$7 WHERE id=$1 AND workspace_id=$2', [p.id, ctx.workspaceId, p.name.trim(), cur, ob, p.opening_date, p.is_active !== false]);
    await audit(q, ctx, 'caisse', p.id, 'modification', { name: old.name, opening_balance: old.opening_balance, opening_date: old.opening_date, is_active: old.is_active }, { name: p.name, opening_balance: ob, opening_date: p.opening_date, is_active: p.is_active !== false }, null);
    return p.id;
  }
  const id = uuid();
  await q.query('INSERT INTO cash_accounts (id, workspace_id, name, currency, opening_balance, opening_date) VALUES ($1,$2,$3,$4,$5::numeric,$6::date)', [id, ctx.workspaceId, p.name.trim(), cur, ob, p.opening_date]);
  await audit(q, ctx, 'caisse', id, 'creation', undefined, { name: p.name, currency: cur, opening_balance: ob, opening_date: p.opening_date }, null);
  return id;
}

// ---------------- Comptes bancaires ----------------
export async function listBankAccounts(q: Queryable, ws: string) {
  const r = await q.query<any>('SELECT id, bank_name, account_label, holder_name, account_number_masked, currency, opening_balance, opening_date, is_tracked, is_active FROM bank_accounts WHERE workspace_id=$1 ORDER BY is_tracked DESC, bank_name', [ws]);
  const ids = r.rows.map((x) => x.id);
  const bal = await balancesBefore(q, ws, 'bank', ids, addDays(todayLocal(), 1));
  const mv = await q.query<any>(
    `SELECT e.account_ref, e.account_kind,
       SUM(CASE WHEN e.amount>0 THEN e.amount ELSE 0 END) AS deposits,
       SUM(CASE WHEN e.amount<0 THEN -e.amount ELSE 0 END) AS withdrawals,
       COUNT(*) FILTER (WHERE e.amount>0 AND NOT t.deposit_confirmed AND t.op_type='depot_bancaire')::int AS unconfirmed
     FROM transaction_entries e JOIN transactions t ON t.id=e.transaction_id
     WHERE e.workspace_id=$1 AND t.status='valide' AND e.account_kind IN ('bank','third_party_bank') AND e.account_ref IS NOT NULL
     GROUP BY e.account_ref, e.account_kind`, [ws]);
  const mvMap = new Map(mv.rows.map((m) => [m.account_ref, m]));
  const rec = await q.query<any>(`SELECT DISTINCT ON (bank_account_id) * FROM reconciliations WHERE workspace_id=$1 ORDER BY bank_account_id, statement_date DESC, created_at DESC`, [ws]);
  const recMap = new Map(rec.rows.map((x) => [x.bank_account_id, x]));
  return r.rows.map((x) => {
    const m = mvMap.get(x.id);
    const last = recMap.get(x.id);
    return {
      ...x,
      currency: x.currency.trim(),
      total_deposits: m?.deposits ?? '0',
      total_withdrawals: m?.withdrawals ?? '0',
      unconfirmed: m?.unconfirmed ?? 0,
      theoretical: x.is_tracked ? fromCents(bal.get(x.id) ?? 0n) : null,
      last_reconciliation: last ?? null,
      confirmed: !!last && toCents(last.gap) === 0n,
    };
  });
}

export async function saveBankAccount(q: Queryable, ctx: Ctx, p: { id?: string; bank_name: string; account_label: string; holder_name?: string; account_number?: string; currency: string; opening_balance?: string; opening_date?: string; is_tracked: boolean; is_active?: boolean }) {
  requirePerm(ctx, 'admin');
  if (!p.bank_name?.trim() || !p.account_label?.trim()) throw new AppError('La banque et le libellé du compte sont obligatoires');
  const cur = String(p.currency || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) throw new AppError('Devise invalide');
  const ob = fromCents(toCents(p.opening_balance || '0'));
  const od = p.opening_date || todayLocal();
  const enc = p.account_number?.trim() ? encryptText(p.account_number.trim()) : null;
  const masked = p.account_number?.trim() ? maskAccountNumber(p.account_number) : null;
  if (p.id) {
    const old = (await q.query<any>('SELECT * FROM bank_accounts WHERE id=$1 AND workspace_id=$2', [p.id, ctx.workspaceId])).rows[0];
    if (!old) throw new AppError('Compte introuvable', 404);
    const used = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transaction_entries WHERE account_ref=$1`, [p.id]);
    if (used.rows[0].n > 0 && (old.currency.trim() !== cur || old.is_tracked !== p.is_tracked)) throw new AppError("La devise et le type (suivi / tiers) d'un compte utilisé ne peuvent pas être modifiés");
    await q.query(
      `UPDATE bank_accounts SET bank_name=$3, account_label=$4, holder_name=$5, account_number_enc=COALESCE($6, account_number_enc), account_number_masked=COALESCE($7, account_number_masked),
       currency=$8, opening_balance=$9::numeric, opening_date=$10::date, is_tracked=$11, is_active=$12 WHERE id=$1 AND workspace_id=$2`,
      [p.id, ctx.workspaceId, p.bank_name.trim(), p.account_label.trim(), p.holder_name ?? null, enc, masked, cur, ob, od, p.is_tracked, p.is_active !== false],
    );
    await audit(q, ctx, 'compte_bancaire', p.id, 'modification', { bank_name: old.bank_name, account_label: old.account_label, opening_balance: old.opening_balance, is_active: old.is_active }, { bank_name: p.bank_name, account_label: p.account_label, opening_balance: ob, is_active: p.is_active !== false, numero_modifie: !!enc }, null);
    return p.id;
  }
  const id = uuid();
  await q.query(
    `INSERT INTO bank_accounts (id, workspace_id, bank_name, account_label, holder_name, account_number_enc, account_number_masked, currency, opening_balance, opening_date, is_tracked)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::numeric,$10::date,$11)`,
    [id, ctx.workspaceId, p.bank_name.trim(), p.account_label.trim(), p.holder_name ?? null, enc, masked, cur, ob, od, p.is_tracked],
  );
  await audit(q, ctx, 'compte_bancaire', id, 'creation', undefined, { bank_name: p.bank_name, account_label: p.account_label, currency: cur, is_tracked: p.is_tracked }, null);
  return id;
}

export async function bankHistory(q: Queryable, ws: string, bankId: string) {
  const r = await q.query<any>(
    `SELECT t.id, t.number, t.op_date, t.op_type, t.label, t.beneficiary_name, t.reference, t.deposit_confirmed, t.deposit_confirmed_at, t.status, e.amount, e.currency,
       (SELECT COUNT(*)::int FROM attachments a WHERE a.transaction_id=t.id AND NOT a.is_archived) AS attachments
     FROM transaction_entries e JOIN transactions t ON t.id=e.transaction_id
     WHERE e.workspace_id=$1 AND e.account_ref=$2 AND e.account_kind IN ('bank','third_party_bank') AND t.status<>'annulee'
     ORDER BY t.op_date DESC, t.seq DESC`, [ws, bankId]);
  return r.rows.map((x) => ({ ...x, op_date: rowDate(x.op_date), currency: x.currency.trim() }));
}

export async function addReconciliation(q: Queryable, ctx: Ctx, p: { bank_account_id: string; statement_date: string; statement_balance: string; notes?: string }) {
  requirePerm(ctx, 'close');
  const acc = (await q.query<any>('SELECT * FROM bank_accounts WHERE id=$1 AND workspace_id=$2 AND is_tracked', [p.bank_account_id, ctx.workspaceId])).rows[0];
  if (!acc) throw new AppError('Compte bancaire suivi introuvable', 404);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.statement_date || '')) throw new AppError('Date du relevé invalide');
  const stmt = toCents(p.statement_balance);
  const th = (await balancesBefore(q, ctx.workspaceId, 'bank', [acc.id], addDays(p.statement_date, 1))).get(acc.id) ?? 0n;
  const gap: Cents = stmt - th;
  const id = uuid();
  await q.query(`INSERT INTO reconciliations (id, workspace_id, bank_account_id, statement_date, statement_balance, theoretical_balance, gap, notes, created_by) VALUES ($1,$2,$3,$4::date,$5::numeric,$6::numeric,$7::numeric,$8,$9)`,
    [id, ctx.workspaceId, acc.id, p.statement_date, fromCents(stmt), fromCents(th), fromCents(gap), p.notes ?? null, ctx.userId]);
  if (gap === 0n) {
    await q.query(`UPDATE transactions SET deposit_confirmed=true, deposit_confirmed_at=now() WHERE workspace_id=$1 AND dest_id=$2 AND status='valide' AND op_date < ($3::date + 1) AND NOT deposit_confirmed`, [ctx.workspaceId, acc.id, p.statement_date]);
  }
  await audit(q, ctx, 'compte_bancaire', acc.id, 'rapprochement_bancaire', undefined, { date: p.statement_date, releve: fromCents(stmt), theorique: fromCents(th), ecart: fromCents(gap) }, p.notes ?? null);
  return { id, theoretical: fromCents(th), gap: fromCents(gap) };
}

// ---------------- Catégories & bénéficiaires ----------------
export async function listCategories(q: Queryable, ws: string) {
  const r = await q.query<any>('SELECT id, parent_id, name, kind, is_active FROM categories WHERE workspace_id=$1 ORDER BY kind, name', [ws]);
  return r.rows;
}

export async function saveCategory(q: Queryable, ctx: Ctx, p: { id?: string; name: string; kind: string; parent_id?: string | null; is_active?: boolean }) {
  requirePerm(ctx, 'write');
  if (!p.name?.trim()) throw new AppError('Le nom est obligatoire');
  if (!['depense', 'entree', 'autre'].includes(p.kind)) throw new AppError('Nature de catégorie invalide');
  if (p.parent_id) {
    const par = (await q.query<any>('SELECT parent_id FROM categories WHERE id=$1 AND workspace_id=$2', [p.parent_id, ctx.workspaceId])).rows[0];
    if (!par) throw new AppError('Catégorie parente introuvable');
    if (par.parent_id) throw new AppError('Une sous-catégorie ne peut pas avoir de sous-catégorie');
  }
  if (p.id) {
    const old = (await q.query<any>('SELECT * FROM categories WHERE id=$1 AND workspace_id=$2', [p.id, ctx.workspaceId])).rows[0];
    if (!old) throw new AppError('Catégorie introuvable', 404);
    await q.query('UPDATE categories SET name=$3, kind=$4, parent_id=$5, is_active=$6 WHERE id=$1 AND workspace_id=$2', [p.id, ctx.workspaceId, p.name.trim(), p.kind, p.parent_id || null, p.is_active !== false]);
    await audit(q, ctx, 'categorie', p.id, p.is_active === false ? 'desactivation' : 'modification', { name: old.name, is_active: old.is_active }, { name: p.name, is_active: p.is_active !== false }, null);
    return p.id;
  }
  const id = uuid();
  await q.query('INSERT INTO categories (id, workspace_id, parent_id, name, kind) VALUES ($1,$2,$3,$4,$5)', [id, ctx.workspaceId, p.parent_id || null, p.name.trim(), p.kind]);
  await audit(q, ctx, 'categorie', id, 'creation', undefined, { name: p.name, kind: p.kind }, null);
  return id;
}

export async function listBeneficiaries(q: Queryable, ws: string) {
  const r = await q.query<any>(
    `SELECT b.id, b.name, b.contact, COUNT(t.id)::int AS n, MAX(t.op_date) AS last_date
     FROM beneficiaries b LEFT JOIN transactions t ON t.beneficiary_id=b.id AND t.status<>'annulee'
     WHERE b.workspace_id=$1 GROUP BY b.id ORDER BY COUNT(t.id) DESC, b.name`, [ws]);
  return r.rows;
}

// ---------------- Taux de change ----------------
export async function listRates(q: Queryable, ws: string) {
  const r = await q.query<any>('SELECT * FROM exchange_rates WHERE workspace_id=$1 ORDER BY rate_date DESC, created_at DESC LIMIT 200', [ws]);
  return r.rows.map((x) => ({ ...x, from_currency: x.from_currency.trim(), to_currency: x.to_currency.trim() }));
}

export async function addRate(q: Queryable, ctx: Ctx, p: { rate_date: string; from_currency: string; to_currency: string; rate: string; source?: string }) {
  requirePerm(ctx, 'write');
  const f = p.from_currency?.toUpperCase();
  const t = p.to_currency?.toUpperCase();
  if (!/^[A-Z]{3}$/.test(f) || !/^[A-Z]{3}$/.test(t) || f === t) throw new AppError('Devises invalides');
  const rate = String(p.rate).replace(',', '.').trim();
  if (!/^\d+(\.\d{1,8})?$/.test(rate) || Number(rate) <= 0) throw new AppError('Taux invalide (8 décimales maximum)');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.rate_date || '')) throw new AppError('Date invalide');
  const id = uuid();
  await q.query('INSERT INTO exchange_rates (id, workspace_id, rate_date, from_currency, to_currency, rate, source, created_by) VALUES ($1,$2,$3::date,$4,$5,$6::numeric,$7,$8)', [id, ctx.workspaceId, p.rate_date, f, t, rate, p.source ?? 'Saisie manuelle', ctx.userId]);
  await audit(q, ctx, 'taux_change', id, 'creation', undefined, { date: p.rate_date, de: f, vers: t, taux: rate }, null);
  return id;
}

/** Taux applicable (direct ou inverse) à une date : dernier taux connu à cette date. */
export async function rateAt(q: Queryable, ws: string, from: string, to: string, date: string): Promise<{ rate: string; date: string; inverse: boolean } | null> {
  if (from === to) return { rate: '1', date, inverse: false };
  const r = await q.query<any>(
    `SELECT rate, rate_date, from_currency FROM exchange_rates WHERE workspace_id=$1 AND rate_date <= $4::date
       AND ((from_currency=$2 AND to_currency=$3) OR (from_currency=$3 AND to_currency=$2))
     ORDER BY rate_date DESC, created_at DESC LIMIT 1`, [ws, from, to, date]);
  if (!r.rows[0]) return null;
  const inv = r.rows[0].from_currency.trim() !== from;
  return { rate: r.rows[0].rate, date: r.rows[0].rate_date, inverse: inv };
}
