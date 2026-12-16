import { Queryable } from '../db';
import { buildEntries, assertBalanced, Entry, EngineError, EngineTx } from '../engine';
import { toCents, fromCents, Cents, formatMoney } from '../money';
import { OP_BY_CODE, opLabel } from '../optypes';
import { uuid } from '../security';
import { addDays, addMonths, frDate, todayLocal } from '../dates';
import { AppError, Ctx, audit, getSettings, loadAccounts, requirePerm } from './core';

export interface TxPayload {
  op_date: string;
  op_type: string;
  amount: string | number;
  currency: string;
  category_id?: string | null;
  subcategory_id?: string | null;
  beneficiary_name?: string | null;
  label?: string | null;
  source_kind?: 'cash' | 'bank' | null;
  source_id?: string | null;
  dest_kind?: 'cash' | 'bank' | null;
  dest_id?: string | null;
  dest_amount?: string | number | null;
  exchange_rate?: string | null;
  third_party_bank?: string | null;
  payment_method?: string | null;
  reference?: string | null;
  project?: string | null;
  authorized_by?: string | null;
  observations?: string | null;
  status?: 'en_attente' | 'valide';
  adjustment_sign?: number | null;
  loan_id?: string | null;
  loan_due_date?: string | null;
  loan_contact?: string | null;
  justification_status?: string | null;
}

const clean = (s: unknown) => (typeof s === 'string' ? s.trim() || null : s ?? null) as string | null;

function normDate(d: string): string {
  if (!d) throw new AppError("La date de l'opération est obligatoire");
  const s = d.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return `${s}:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s.slice(0, 19);
  throw new AppError(`Date invalide : ${d}`);
}

export function rowDate(v: string): string {
  return String(v).replace(' ', 'T').slice(0, 19);
}

async function nextNumber(q: Queryable, ws: string, date: string): Promise<{ seq: number; number: string }> {
  const r = await q.query<{ m: number | null }>('SELECT MAX(seq) AS m FROM transactions WHERE workspace_id=$1', [ws]);
  const seq = Number(r.rows[0]?.m ?? 0) + 1;
  return { seq, number: `TRX-${date.slice(0, 4)}-${String(seq).padStart(6, '0')}` };
}

async function upsertBeneficiary(q: Queryable, ws: string, name: string | null): Promise<string | null> {
  if (!name) return null;
  const r = await q.query<{ id: string }>('SELECT id FROM beneficiaries WHERE workspace_id=$1 AND lower(name)=lower($2)', [ws, name]);
  if (r.rows[0]) return r.rows[0].id;
  const id = uuid();
  await q.query('INSERT INTO beneficiaries (id, workspace_id, name) VALUES ($1,$2,$3)', [id, ws, name]);
  return id;
}

async function defaultCategory(q: Queryable, ws: string, opType: string): Promise<string | null> {
  const name = OP_BY_CODE[opType]?.defaultCategory;
  if (!name) return null;
  const r = await q.query<{ id: string }>('SELECT id FROM categories WHERE workspace_id=$1 AND name=$2 AND parent_id IS NULL', [ws, name]);
  return r.rows[0]?.id ?? null;
}

/** Refuse toute écriture affectant une caisse dont une journée >= date est clôturée. */
export async function assertNotClosed(q: Queryable, ws: string, entries: Entry[], opDate: string) {
  const cashIds = [...new Set(entries.filter((e) => e.account_kind === 'cash' && e.account_ref).map((e) => e.account_ref!))];
  for (const id of cashIds) {
    const r = await q.query<any>(
      `SELECT c.closure_date, a.name FROM cash_closures c JOIN cash_accounts a ON a.id=c.cash_account_id
       WHERE c.workspace_id=$1 AND c.cash_account_id=$2 AND c.status='validee' AND c.closure_date >= $3::date
       ORDER BY c.closure_date DESC LIMIT 1`,
      [ws, id, opDate.slice(0, 10)],
    );
    if (r.rows[0]) {
      throw new AppError(
        `Période clôturée : la caisse « ${r.rows[0].name} » est clôturée au ${frDate(r.rows[0].closure_date)}. Une réouverture autorisée de la clôture est nécessaire avant toute correction.`,
        409, 'PERIOD_CLOSED',
      );
    }
  }
}

export interface DuplicateHit { id: string; number: string; op_date: string; amount: string; currency: string; beneficiary_name: string | null; label: string }

export async function findDuplicates(q: Queryable, ws: string, p: { op_date: string; op_type: string; amount: Cents; currency: string; beneficiary_name?: string | null }, excludeId?: string): Promise<DuplicateHit[]> {
  const r = await q.query<any>(
    `SELECT id, number, op_date, amount, currency, beneficiary_name, label FROM transactions
     WHERE workspace_id=$1 AND status<>'annulee' AND op_type=$2 AND amount=$3::numeric AND currency=$4
       AND op_date::date = $5::date AND ($6::text IS NULL OR beneficiary_name IS NULL OR lower(beneficiary_name)=lower($6::text))
       AND ($7::uuid IS NULL OR id<>$7::uuid)
     LIMIT 5`,
    [ws, p.op_type, fromCents(p.amount), p.currency, p.op_date.slice(0, 10), p.beneficiary_name ?? null, excludeId ?? null],
  );
  return r.rows.map((x) => ({ ...x, op_date: rowDate(x.op_date) }));
}

interface Prepared {
  row: Record<string, unknown>;
  entries: Entry[];
  warnings: string[];
}

async function prepare(q: Queryable, ctx: Ctx, p: TxPayload, existing?: any): Promise<Prepared> {
  const t = OP_BY_CODE[p.op_type];
  if (!t) throw new AppError("Type d'opération invalide");
  if (t.effect === 'action') throw new AppError("L'annulation et la correction se font depuis le journal des transactions (bouton Annuler / Corriger).");
  let amount: Cents;
  try {
    amount = toCents(p.amount);
  } catch (e: any) {
    throw new AppError(e.message);
  }
  if (amount <= 0n) throw new AppError('Le montant doit être strictement positif');
  const currency = String(p.currency || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new AppError('Devise invalide');
  const op_date = normDate(p.op_date);
  const ws = ctx.workspaceId;
  const accounts = await loadAccounts(q, ws);
  const warnings: string[] = [];

  const beneficiary_name = clean(p.beneficiary_name);
  const beneficiary_id = await upsertBeneficiary(q, ws, beneficiary_name);
  let category_id = clean(p.category_id);
  if (category_id) {
    const c = await q.query('SELECT id FROM categories WHERE id=$1 AND workspace_id=$2', [category_id, ws]);
    if (!c.rows[0]) throw new AppError('Catégorie introuvable');
  } else if (t.effect === 'expense' || t.effect === 'receipt') {
    category_id = await defaultCategory(q, ws, p.op_type);
  }
  let subcategory_id = clean(p.subcategory_id);
  if (subcategory_id) {
    const c = await q.query<any>('SELECT parent_id FROM categories WHERE id=$1 AND workspace_id=$2', [subcategory_id, ws]);
    if (!c.rows[0]) throw new AppError('Sous-catégorie introuvable');
    if (!category_id) category_id = c.rows[0].parent_id;
  }

  // Prêts
  let loan_id = clean(p.loan_id);
  if (t.effect === 'loan_out') {
    if (!beneficiary_name) throw new AppError('Le nom du débiteur (bénéficiaire) est obligatoire pour un prêt');
    if (existing?.loan_id) {
      loan_id = existing.loan_id;
      await q.query(
        `UPDATE loans SET debtor_name=$2, loan_date=$3::date, principal=$4::numeric, currency=$5, purpose=$6, due_date=$7, debtor_contact=COALESCE($8, debtor_contact) WHERE id=$1`,
        [loan_id, beneficiary_name, op_date.slice(0, 10), fromCents(amount), currency, clean(p.label), clean(p.loan_due_date), clean(p.loan_contact)],
      );
    } else {
      loan_id = uuid();
      await q.query(
        `INSERT INTO loans (id, workspace_id, debtor_name, debtor_contact, loan_date, principal, currency, purpose, due_date, observations)
         VALUES ($1,$2,$3,$4,$5::date,$6::numeric,$7,$8,$9,$10)`,
        [loan_id, ws, beneficiary_name, clean(p.loan_contact), op_date.slice(0, 10), fromCents(amount), currency, clean(p.label), clean(p.loan_due_date), clean(p.observations)],
      );
    }
  } else if (t.effect === 'loan_recovery' || (p.op_type === 'remboursement_recu' && loan_id)) {
    if (!loan_id) throw new AppError('Sélectionnez le prêt remboursé');
    const l = await q.query<any>('SELECT * FROM loans WHERE id=$1 AND workspace_id=$2', [loan_id, ws]);
    if (!l.rows[0]) throw new AppError('Prêt introuvable');
    if (l.rows[0].currency.trim() !== currency) throw new AppError(`Le prêt est libellé en ${l.rows[0].currency} : le remboursement doit être saisi dans la même devise`);
    const rem = await loanRemaining(q, loan_id, existing?.id);
    if (amount > rem) throw new AppError(`Le remboursement (${formatMoney(amount, currency)}) dépasse le solde restant dû (${formatMoney(rem, currency)})`);
  } else {
    loan_id = null;
  }

  let entries: Entry[];
  try {
    entries = buildEntries(
      {
        op_type: p.op_type, amount, currency,
        source_kind: p.source_kind ?? null, source_id: clean(p.source_id),
        dest_kind: p.dest_kind ?? null, dest_id: clean(p.dest_id),
        dest_amount: p.dest_amount ? toCents(p.dest_amount) : null,
        exchange_rate: clean(p.exchange_rate),
        category_id, loan_id,
        adjustment_sign: p.adjustment_sign ? Number(p.adjustment_sign) : null,
        third_party_bank: clean(p.third_party_bank),
      },
      accounts,
    );
    assertBalanced(entries);
  } catch (e) {
    if (e instanceof EngineError) throw new AppError(e.message);
    throw e;
  }

  const fx = entries.filter((e) => e.account_kind === 'fx');
  const destAmount = fx.length ? -fx.find((e) => e.amount < 0n)!.amount : null;
  const settings = await getSettings(q, ws);
  let status: 'en_attente' | 'valide' = p.status === 'en_attente' ? 'en_attente' : 'valide';
  if (status === 'valide' && settings.require_validation && !ctx.perms.includes('validate')) {
    status = 'en_attente';
    warnings.push('Validation requise : l’opération est enregistrée « en attente » jusqu’à validation.');
  }

  const label = clean(p.label) || `${t.label}${beneficiary_name ? ' — ' + beneficiary_name : ''}`;
  const destAcc = entries.find((e) => e.amount > 0n && (e.account_kind === 'cash' || e.account_kind === 'bank'));
  return {
    entries,
    warnings,
    row: {
      op_date, op_type: p.op_type, amount: fromCents(amount), currency, category_id, subcategory_id,
      beneficiary_id, beneficiary_name, label,
      source_kind: entries.some((e) => e.amount < 0n && (e.account_kind === 'cash' || e.account_kind === 'bank')) ? (p.source_kind ?? (p.op_type === 'depot_bancaire' || p.op_type === 'manquant' ? 'cash' : p.source_kind)) ?? null : null,
      source_id: clean(p.source_id),
      dest_kind: destAcc ? (destAcc.account_kind as 'cash' | 'bank') : p.dest_kind ?? null,
      dest_id: clean(p.dest_id),
      dest_amount: destAmount !== null ? fromCents(destAmount) : null,
      dest_currency: destAmount !== null ? fx.find((e) => e.amount < 0n)!.currency : null,
      exchange_rate: clean(p.exchange_rate),
      third_party_bank: clean(p.third_party_bank),
      payment_method: clean(p.payment_method), reference: clean(p.reference), project: clean(p.project),
      authorized_by: clean(p.authorized_by), observations: clean(p.observations),
      status, adjustment_sign: p.adjustment_sign ? Number(p.adjustment_sign) : null, loan_id,
    },
  };
}

async function insertEntries(q: Queryable, ws: string, txId: string, entries: Entry[]) {
  for (const e of entries) {
    await q.query(
      'INSERT INTO transaction_entries (id, workspace_id, transaction_id, account_kind, account_ref, currency, amount) VALUES ($1,$2,$3,$4,$5,$6,$7::numeric)',
      [uuid(), ws, txId, e.account_kind, e.account_ref, e.currency, fromCents(e.amount)],
    );
  }
}

export async function loanRemaining(q: Queryable, loanId: string, excludeTxId?: string): Promise<Cents> {
  const r = await q.query<any>(
    `SELECT l.principal,
      COALESCE((SELECT SUM(-e.amount) FROM transaction_entries e JOIN transactions t ON t.id=e.transaction_id
        WHERE e.account_kind='receivable' AND e.account_ref=l.id AND e.amount<0 AND t.status<>'annulee' AND ($2::uuid IS NULL OR t.id<>$2::uuid)),0) AS repaid
     FROM loans l WHERE l.id=$1`,
    [loanId, excludeTxId ?? null],
  );
  if (!r.rows[0]) return 0n;
  return toCents(r.rows[0].principal) - toCents(r.rows[0].repaid);
}

export async function createTransaction(q: Queryable, ctx: Ctx, p: TxPayload, opts: { force?: boolean; recurringId?: string; sourceTxId?: string } = {}) {
  requirePerm(ctx, 'write');
  const prep = await prepare(q, ctx, p);
  const r = prep.row as any;
  if (!opts.force) {
    const dups = await findDuplicates(q, ctx.workspaceId, { op_date: r.op_date, op_type: r.op_type, amount: toCents(r.amount), currency: r.currency, beneficiary_name: r.beneficiary_name });
    if (dups.length) throw new AppError('Doublon potentiel détecté : une opération identique existe déjà ce jour-là.', 409, 'DUPLICATE', dups);
  }
  if (r.status === 'valide') await assertNotClosed(q, ctx.workspaceId, prep.entries, r.op_date);
  const id = uuid();
  const { seq, number } = await nextNumber(q, ctx.workspaceId, r.op_date);
  const justif = p.justification_status && ['justifie', 'partiel', 'non_justifie', 'en_attente'].includes(p.justification_status) ? p.justification_status : 'non_justifie';
  await q.query(
    `INSERT INTO transactions (id, workspace_id, seq, number, op_date, op_type, amount, currency, category_id, subcategory_id,
      beneficiary_id, beneficiary_name, label, source_kind, source_id, dest_kind, dest_id, dest_amount, dest_currency, exchange_rate,
      third_party_bank, payment_method, reference, project, authorized_by, observations, status, adjustment_sign, loan_id,
      recurring_id, source_tx_id, justification_status, created_by, validated_by, validated_at)
     VALUES ($1,$2,$3,$4,$5::timestamp,$6,$7::numeric,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::numeric,$19,$20::numeric,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35)`,
    [id, ctx.workspaceId, seq, number, r.op_date, r.op_type, r.amount, r.currency, r.category_id, r.subcategory_id,
      r.beneficiary_id, r.beneficiary_name, r.label, r.source_kind, r.source_id, r.dest_kind, r.dest_id, r.dest_amount, r.dest_currency, r.exchange_rate,
      r.third_party_bank, r.payment_method, r.reference, r.project, r.authorized_by, r.observations, r.status, r.adjustment_sign, r.loan_id,
      opts.recurringId ?? null, opts.sourceTxId ?? null, justif, ctx.userId,
      r.status === 'valide' ? ctx.userId : null, r.status === 'valide' ? new Date().toISOString() : null],
  );
  await insertEntries(q, ctx.workspaceId, id, prep.entries);
  if (r.loan_id && (r.op_type === 'recouvrement_pret' || r.op_type === 'remboursement_recu')) {
    await q.query('INSERT INTO repayments (id, workspace_id, loan_id, transaction_id) VALUES ($1,$2,$3,$4)', [uuid(), ctx.workspaceId, r.loan_id, id]);
  }
  await audit(q, ctx, 'transaction', id, 'creation', undefined, { number, ...r }, null);
  return { id, number, status: r.status as string, warnings: prep.warnings };
}

export async function getTxRow(q: Queryable, ws: string, id: string) {
  const r = await q.query<any>('SELECT * FROM transactions WHERE id=$1 AND workspace_id=$2', [id, ws]);
  if (!r.rows[0]) throw new AppError('Opération introuvable', 404);
  return r.rows[0];
}

async function currentEntries(q: Queryable, txId: string): Promise<Entry[]> {
  const r = await q.query<any>('SELECT account_kind, account_ref, currency, amount FROM transaction_entries WHERE transaction_id=$1', [txId]);
  return r.rows.map((x) => ({ account_kind: x.account_kind, account_ref: x.account_ref, currency: x.currency.trim(), amount: toCents(x.amount) }));
}

export async function updateTransaction(q: Queryable, ctx: Ctx, id: string, p: TxPayload, reason: string) {
  requirePerm(ctx, 'write');
  if (!reason || reason.trim().length < 3) throw new AppError('Le motif de la modification est obligatoire');
  const old = await getTxRow(q, ctx.workspaceId, id);
  if (old.status === 'annulee') throw new AppError('Une opération annulée ne peut plus être modifiée');
  if (old.op_type === 'regularisation' && old.loan_id) throw new AppError('Une régularisation de créance ne peut pas être modifiée : annulez-la puis ressaisissez-la.');
  if (p.op_type !== old.op_type && (old.op_type === 'pret_accorde' || p.op_type === 'pret_accorde')) {
    throw new AppError('Le type « Prêt accordé » ne peut pas être changé : annulez l’opération et ressaisissez-la.');
  }
  const oldEntries = await currentEntries(q, id);
  if (old.status === 'valide') await assertNotClosed(q, ctx.workspaceId, oldEntries, rowDate(old.op_date));
  const prep = await prepare(q, ctx, { ...p, status: old.status === 'valide' ? 'valide' : p.status }, old);
  const r = prep.row as any;
  if (r.status === 'valide') await assertNotClosed(q, ctx.workspaceId, prep.entries, r.op_date);
  if (old.op_type === 'pret_accorde') {
    const rem = await loanRemaining(q, old.loan_id);
    const repaid = toCents(old.amount) - rem;
    if (toCents(r.amount) < repaid) throw new AppError('Le nouveau montant du prêt est inférieur aux remboursements déjà reçus');
  }
  await q.query(
    `UPDATE transactions SET op_date=$3::timestamp, op_type=$4, amount=$5::numeric, currency=$6, category_id=$7, subcategory_id=$8,
      beneficiary_id=$9, beneficiary_name=$10, label=$11, source_kind=$12, source_id=$13, dest_kind=$14, dest_id=$15,
      dest_amount=$16::numeric, dest_currency=$17, exchange_rate=$18::numeric, third_party_bank=$19, payment_method=$20, reference=$21,
      project=$22, authorized_by=$23, observations=$24, adjustment_sign=$25, loan_id=$26, status=$27,
      updated_by=$28, updated_at=now(), version=version+1
     WHERE id=$1 AND workspace_id=$2`,
    [id, ctx.workspaceId, r.op_date, r.op_type, r.amount, r.currency, r.category_id, r.subcategory_id,
      r.beneficiary_id, r.beneficiary_name, r.label, r.source_kind, r.source_id, r.dest_kind, r.dest_id,
      r.dest_amount, r.dest_currency, r.exchange_rate, r.third_party_bank, r.payment_method, r.reference,
      r.project, r.authorized_by, r.observations, r.adjustment_sign, r.loan_id, r.status, ctx.userId],
  );
  await q.query('DELETE FROM transaction_entries WHERE transaction_id=$1', [id]);
  await insertEntries(q, ctx.workspaceId, id, prep.entries);
  if (old.loan_id !== r.loan_id && (r.op_type === 'recouvrement_pret' || r.op_type === 'remboursement_recu')) {
    await q.query('DELETE FROM repayments WHERE transaction_id=$1', [id]);
    if (r.loan_id) await q.query('INSERT INTO repayments (id, workspace_id, loan_id, transaction_id) VALUES ($1,$2,$3,$4)', [uuid(), ctx.workspaceId, r.loan_id, id]);
  }
  const changed: Record<string, { avant: unknown; apres: unknown }> = {};
  for (const k of Object.keys(r)) {
    const before = k === 'op_date' ? rowDate(old[k]) : old[k] === null || old[k] === undefined ? null : String(old[k]).trim();
    const after = r[k] === null || r[k] === undefined ? null : String(r[k]).trim();
    if (k === 'beneficiary_id') continue;
    if (before !== after && !(k === 'amount' || k === 'dest_amount' || k === 'exchange_rate') ) changed[k] = { avant: before, apres: after };
    else if ((k === 'amount' || k === 'dest_amount' || k === 'exchange_rate') && (before === null ? null : Number(before)) !== (after === null ? null : Number(after))) changed[k] = { avant: before, apres: after };
  }
  await audit(q, ctx, 'transaction', id, 'modification', Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.avant])), Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.apres])), reason.trim());
  return { id, number: old.number, warnings: prep.warnings, changed: Object.keys(changed) };
}

export async function cancelTransaction(q: Queryable, ctx: Ctx, id: string, reason: string) {
  requirePerm(ctx, 'write');
  if (!reason || reason.trim().length < 3) throw new AppError("Le motif de l'annulation est obligatoire");
  const old = await getTxRow(q, ctx.workspaceId, id);
  if (old.status === 'annulee') throw new AppError('Opération déjà annulée');
  const entries = await currentEntries(q, id);
  if (old.status === 'valide') await assertNotClosed(q, ctx.workspaceId, entries, rowDate(old.op_date));
  if (old.op_type === 'pret_accorde') {
    const rep = await q.query<any>(`SELECT COUNT(*)::int AS n FROM repayments r JOIN transactions t ON t.id=r.transaction_id WHERE r.loan_id=$1 AND t.status<>'annulee'`, [old.loan_id]);
    if (Number(rep.rows[0].n) > 0) throw new AppError('Ce prêt a des remboursements enregistrés : annulez-les d’abord.');
  }
  await q.query(`UPDATE transactions SET status='annulee', cancel_reason=$3, updated_by=$4, updated_at=now(), version=version+1 WHERE id=$1 AND workspace_id=$2`, [id, ctx.workspaceId, reason.trim(), ctx.userId]);
  await audit(q, ctx, 'transaction', id, 'annulation', { status: old.status }, { status: 'annulee' }, reason.trim());
  return { id, number: old.number };
}

export async function validateTransaction(q: Queryable, ctx: Ctx, id: string) {
  requirePerm(ctx, 'validate');
  const old = await getTxRow(q, ctx.workspaceId, id);
  if (old.status !== 'en_attente') throw new AppError("Seule une opération en attente peut être validée");
  const entries = await currentEntries(q, id);
  await assertNotClosed(q, ctx.workspaceId, entries, rowDate(old.op_date));
  await q.query(`UPDATE transactions SET status='valide', validated_by=$3, validated_at=now(), version=version+1 WHERE id=$1 AND workspace_id=$2`, [id, ctx.workspaceId, ctx.userId]);
  await audit(q, ctx, 'transaction', id, 'validation', { status: 'en_attente' }, { status: 'valide' }, null);
  return { id, number: old.number };
}

export async function setJustification(q: Queryable, ctx: Ctx, id: string, status: string) {
  if (!['justifie', 'partiel', 'non_justifie', 'en_attente'].includes(status)) throw new AppError('Statut de justification invalide');
  if ((status === 'justifie' || status === 'partiel') && !ctx.perms.includes('validate') && !ctx.perms.includes('admin')) {
    requirePerm(ctx, 'write');
  }
  const old = await getTxRow(q, ctx.workspaceId, id);
  await q.query('UPDATE transactions SET justification_status=$3 WHERE id=$1 AND workspace_id=$2', [id, ctx.workspaceId, status]);
  await audit(q, ctx, 'transaction', id, 'justification', { justification_status: old.justification_status }, { justification_status: status }, null);
}

export async function confirmDeposit(q: Queryable, ctx: Ctx, id: string, confirmed: boolean) {
  requirePerm(ctx, 'write');
  const old = await getTxRow(q, ctx.workspaceId, id);
  if (old.op_type !== 'depot_bancaire' && old.dest_kind !== 'bank') throw new AppError("Cette opération n'est pas un dépôt bancaire");
  await q.query('UPDATE transactions SET deposit_confirmed=$3, deposit_confirmed_at=CASE WHEN $3 THEN now() ELSE NULL END WHERE id=$1 AND workspace_id=$2', [id, ctx.workspaceId, confirmed]);
  await audit(q, ctx, 'transaction', id, confirmed ? 'confirmation_depot' : 'annulation_confirmation_depot', { deposit_confirmed: old.deposit_confirmed }, { deposit_confirmed: confirmed }, null);
}

// ------------------------------------------------------------------
// Lecture
// ------------------------------------------------------------------
export interface TxFilters {
  from?: string;
  to?: string;
  currency?: string;
  status?: string; // 'valide' | 'en_attente' | 'annulee' | 'all'
  op_type?: string;
  category_id?: string;
  beneficiary?: string;
  project?: string;
  account_id?: string;
  search?: string;
  justification?: string;
  bucket?: string;
  category_name?: string;
}

export function buildWhere(ws: string, f: TxFilters, alias = 't') {
  const where = [`${alias}.workspace_id=$1`];
  const params: unknown[] = [ws];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.from) add(`${alias}.op_date >= ?::date`, f.from);
  if (f.to) add(`${alias}.op_date < (?::date + 1)`, f.to);
  if (f.currency) {
    params.push(f.currency);
    where.push(`(${alias}.currency = $${params.length} OR ${alias}.dest_currency = $${params.length})`);
  }
  if (f.status && f.status !== 'all') add(`${alias}.status = ?`, f.status);
  if (f.op_type) add(`${alias}.op_type = ?`, f.op_type);
  if (f.category_id) {
    params.push(f.category_id);
    where.push(`(${alias}.category_id = $${params.length}::uuid OR ${alias}.subcategory_id = $${params.length}::uuid)`);
  }
  if (f.beneficiary) add(`lower(${alias}.beneficiary_name) LIKE lower(?)`, `%${f.beneficiary}%`);
  if (f.project) add(`lower(${alias}.project) LIKE lower(?)`, `%${f.project}%`);
  if (f.account_id) add(`EXISTS (SELECT 1 FROM transaction_entries x WHERE x.transaction_id=${alias}.id AND x.account_ref=?::uuid AND x.account_kind IN ('cash','bank'))`, f.account_id);
  if (f.justification) add(`${alias}.justification_status = ?`, f.justification);
  if (f.category_name) {
    params.push(f.category_name);
    where.push(`EXISTS (SELECT 1 FROM categories cx LEFT JOIN categories px ON px.id=cx.parent_id WHERE cx.id=${alias}.category_id AND (cx.name=$${params.length} OR px.name=$${params.length}))`);
  }
  if (f.search) {
    params.push(`%${f.search}%`);
    const i = params.length;
    where.push(`(${alias}.number ILIKE $${i} OR ${alias}.label ILIKE $${i} OR ${alias}.beneficiary_name ILIKE $${i} OR ${alias}.reference ILIKE $${i} OR ${alias}.observations ILIKE $${i})`);
  }
  return { where: where.join(' AND '), params };
}

/** Charge les opérations (avec écritures) au format du moteur. */
export async function loadEngineTxs(q: Queryable, ws: string, f: TxFilters): Promise<(EngineTx & { row: any })[]> {
  const { where, params } = buildWhere(ws, { ...f, currency: undefined, status: f.status ?? 'valide' });
  const txr = await q.query<any>(
    `SELECT t.*, c.name AS category_name, pc.name AS parent_category_name, sc.name AS subcategory_name
     FROM transactions t
     LEFT JOIN categories c ON c.id=t.category_id
     LEFT JOIN categories pc ON pc.id=c.parent_id
     LEFT JOIN categories sc ON sc.id=t.subcategory_id
     WHERE ${where} ORDER BY t.op_date, t.seq`,
    params,
  );
  if (!txr.rows.length) return [];
  const ids = txr.rows.map((r) => r.id);
  const er = await q.query<any>(`SELECT transaction_id, account_kind, account_ref, currency, amount FROM transaction_entries WHERE transaction_id = ANY($1::uuid[])`, [ids]);
  const byTx = new Map<string, Entry[]>();
  for (const e of er.rows) {
    const list = byTx.get(e.transaction_id) ?? [];
    list.push({ account_kind: e.account_kind, account_ref: e.account_ref, currency: e.currency.trim(), amount: toCents(e.amount) });
    byTx.set(e.transaction_id, list);
  }
  return txr.rows.map((r) => ({
    id: r.id, number: r.number, op_date: rowDate(r.op_date), op_type: r.op_type, label: r.label,
    beneficiary_name: r.beneficiary_name, category_id: r.category_id, project: r.project,
    justification_status: r.justification_status, third_party_bank: r.third_party_bank,
    entries: byTx.get(r.id) ?? [], row: { ...r, op_date: rowDate(r.op_date), currency: r.currency.trim() },
  }));
}

/** Solde théorique validé de comptes à une date (exclue) : solde initial + écritures validées antérieures. */
export async function balancesBefore(q: Queryable, ws: string, kind: 'cash' | 'bank', ids: string[], beforeDate: string | null): Promise<Map<string, Cents>> {
  const out = new Map<string, Cents>();
  if (!ids.length) return out;
  const table = kind === 'cash' ? 'cash_accounts' : 'bank_accounts';
  // Le solde initial ne s'applique qu'à partir de la date d'ouverture du compte
  const base = await q.query<any>(`SELECT id, CASE WHEN $3::date IS NULL OR opening_date <= $3::date THEN opening_balance ELSE 0 END AS opening_balance FROM ${table} WHERE workspace_id=$1 AND id = ANY($2::uuid[])`, [ws, ids, beforeDate]);
  for (const r of base.rows) out.set(r.id, toCents(r.opening_balance));
  const mv = await q.query<any>(
    `SELECT e.account_ref, SUM(e.amount) AS s FROM transaction_entries e JOIN transactions t ON t.id=e.transaction_id
     WHERE e.workspace_id=$1 AND t.status='valide' AND e.account_kind=$2 AND e.account_ref = ANY($3::uuid[])
       AND ($4::date IS NULL OR t.op_date < $4::date)
     GROUP BY e.account_ref`,
    [ws, kind, ids, beforeDate],
  );
  for (const r of mv.rows) out.set(r.account_ref, (out.get(r.account_ref) ?? 0n) + toCents(r.s));
  return out;
}

// ------------------------------------------------------------------
// Opérations récurrentes
// ------------------------------------------------------------------
export async function createRecurring(q: Queryable, ctx: Ctx, template: TxPayload, frequency: string, nextDate: string, endDate?: string | null) {
  requirePerm(ctx, 'write');
  if (!['quotidienne', 'hebdomadaire', 'mensuelle'].includes(frequency)) throw new AppError('Fréquence invalide');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) throw new AppError('Date de prochaine échéance invalide');
  const id = uuid();
  const { op_date: _d, ...tpl } = template;
  await q.query('INSERT INTO recurring_operations (id, workspace_id, template, frequency, next_date, end_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, ctx.workspaceId, JSON.stringify(tpl), frequency, nextDate, endDate || null, ctx.userId]);
  await audit(q, ctx, 'recurrence', id, 'creation', undefined, { frequency, nextDate, template: tpl }, null);
  return id;
}

/** Génère les opérations récurrentes échues, en attente de validation (aucun effet sur le solde validé). */
export async function runDueRecurring(q: Queryable, ctx: Ctx) {
  const today = todayLocal();
  const rec = await q.query<any>(`SELECT * FROM recurring_operations WHERE workspace_id=$1 AND is_active AND next_date <= $2::date`, [ctx.workspaceId, today]);
  const created: string[] = [];
  for (const r of rec.rows) {
    let next = String(r.next_date).slice(0, 10);
    let guard = 0;
    while (next <= today && (!r.end_date || next <= String(r.end_date).slice(0, 10)) && guard++ < 62) {
      try {
        const res = await createTransaction(q, ctx, { ...r.template, op_date: `${next}T08:00`, status: 'en_attente' }, { force: true, recurringId: r.id });
        created.push(res.number);
      } catch {
        /* une échéance invalide (compte désactivé...) est ignorée */
      }
      next = r.frequency === 'quotidienne' ? addDays(next, 1) : r.frequency === 'hebdomadaire' ? addDays(next, 7) : addMonths(next, 1);
    }
    await q.query('UPDATE recurring_operations SET next_date=$2, is_active = ($3::date IS NULL OR $2::date <= $3::date) WHERE id=$1', [r.id, next, r.end_date]);
  }
  return created;
}

export { opLabel };
