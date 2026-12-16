import { Queryable } from '../db';
import { fromCents, toCents, formatMoney } from '../money';
import { uuid } from '../security';
import { nowLocal } from '../dates';
import { AppError, Ctx, audit, requirePerm } from './core';
import { assertNotClosed, createTransaction, loanRemaining, rowDate } from './transactions';
import { loansOverview, serializeLoan } from './analytics';

export async function listLoans(q: Queryable, ws: string) {
  const loans = await loansOverview(q, ws);
  const reps = await q.query<any>(
    `SELECT r.loan_id, r.kind, t.id, t.number, t.op_date, t.amount, t.currency, t.status, t.label
     FROM repayments r JOIN transactions t ON t.id=r.transaction_id WHERE r.workspace_id=$1 ORDER BY t.op_date`, [ws]);
  return loans.map((l) => ({
    ...serializeLoan(l),
    repayments: reps.rows.filter((r) => r.loan_id === l.id).map((r) => ({ ...r, op_date: rowDate(r.op_date), currency: r.currency.trim() })),
  }));
}

export async function createLoan(q: Queryable, ctx: Ctx, p: { debtor_name: string; debtor_contact?: string; loan_date: string; amount: string; currency: string; purpose?: string; due_date?: string; source_kind: 'cash' | 'bank'; source_id: string; observations?: string; authorized_by?: string }, force = false) {
  return createTransaction(q, ctx, {
    op_type: 'pret_accorde', op_date: p.loan_date, amount: p.amount, currency: p.currency, beneficiary_name: p.debtor_name,
    label: p.purpose || `Prêt accordé à ${p.debtor_name}`, loan_due_date: p.due_date || null, loan_contact: p.debtor_contact || null,
    source_kind: p.source_kind, source_id: p.source_id, observations: p.observations, authorized_by: p.authorized_by,
  }, { force });
}

export async function repayLoan(q: Queryable, ctx: Ctx, loanId: string, p: { date: string; amount: string; dest_kind: 'cash' | 'bank'; dest_id: string; observations?: string; reference?: string }) {
  const l = (await q.query<any>('SELECT * FROM loans WHERE id=$1 AND workspace_id=$2', [loanId, ctx.workspaceId])).rows[0];
  if (!l) throw new AppError('Prêt introuvable', 404);
  return createTransaction(q, ctx, {
    op_type: 'recouvrement_pret', op_date: p.date, amount: p.amount, currency: l.currency.trim(), loan_id: loanId,
    beneficiary_name: l.debtor_name, label: `Remboursement du prêt — ${l.debtor_name}`, dest_kind: p.dest_kind, dest_id: p.dest_id,
    observations: p.observations, reference: p.reference,
  }, { force: true });
}

/** Régularisation autorisée d'une créance (abandon / passage en perte) : diminue la créance sans mouvement de caisse. */
export async function regularizeLoan(q: Queryable, ctx: Ctx, loanId: string, p: { amount: string; reason: string; date?: string }) {
  requirePerm(ctx, 'validate');
  if (!p.reason || p.reason.trim().length < 5) throw new AppError('Le motif de la régularisation est obligatoire');
  const l = (await q.query<any>('SELECT * FROM loans WHERE id=$1 AND workspace_id=$2', [loanId, ctx.workspaceId])).rows[0];
  if (!l) throw new AppError('Prêt introuvable', 404);
  const amount = toCents(p.amount);
  const cur = l.currency.trim();
  const rem = await loanRemaining(q, loanId);
  if (amount <= 0n || amount > rem) throw new AppError(`Montant invalide : le solde restant dû est de ${formatMoney(rem, cur)}`);
  const cat = (await q.query<any>(`SELECT id FROM categories WHERE workspace_id=$1 AND name='Créances irrécouvrables' LIMIT 1`, [ctx.workspaceId])).rows[0];
  const id = uuid();
  const seqR = await q.query<any>('SELECT COALESCE(MAX(seq),0)+1 AS s FROM transactions WHERE workspace_id=$1', [ctx.workspaceId]);
  const seq = Number(seqR.rows[0].s);
  const date = p.date ? `${p.date}T12:00:00` : nowLocal();
  const number = `TRX-${date.slice(0, 4)}-${String(seq).padStart(6, '0')}`;
  await q.query(
    `INSERT INTO transactions (id, workspace_id, seq, number, op_date, op_type, amount, currency, category_id, beneficiary_name, label, status, loan_id, observations, created_by, validated_by, validated_at, justification_status)
     VALUES ($1,$2,$3,$4,$5::timestamp,'regularisation',$6::numeric,$7,$8,$9,$10,'valide',$11,$12,$13,$13,now(),'en_attente')`,
    [id, ctx.workspaceId, seq, number, date, fromCents(amount), cur, cat?.id ?? null, l.debtor_name, `Régularisation de créance — ${l.debtor_name}`, loanId, p.reason.trim(), ctx.userId],
  );
  await q.query(`INSERT INTO transaction_entries (id, workspace_id, transaction_id, account_kind, account_ref, currency, amount) VALUES ($1,$2,$3,'receivable',$4,$5,$6::numeric), ($7,$2,$3,'expense',$8,$5,$9::numeric)`,
    [uuid(), ctx.workspaceId, id, loanId, cur, fromCents(-amount), uuid(), cat?.id ?? null, fromCents(amount)]);
  await q.query(`INSERT INTO repayments (id, workspace_id, loan_id, transaction_id, kind) VALUES ($1,$2,$3,$4,'regularisation')`, [uuid(), ctx.workspaceId, loanId, id]);
  await audit(q, ctx, 'pret', loanId, 'regularisation_creance', { restant: fromCents(rem) }, { regularise: fromCents(amount), restant: fromCents(rem - amount) }, p.reason.trim());
  return { id, number };
}

export async function updateLoanInfo(q: Queryable, ctx: Ctx, loanId: string, p: { debtor_contact?: string; due_date?: string | null; in_dispute?: boolean; observations?: string }) {
  requirePerm(ctx, 'write');
  const l = (await q.query<any>('SELECT * FROM loans WHERE id=$1 AND workspace_id=$2', [loanId, ctx.workspaceId])).rows[0];
  if (!l) throw new AppError('Prêt introuvable', 404);
  const n = { debtor_contact: p.debtor_contact ?? l.debtor_contact, due_date: p.due_date === undefined ? l.due_date : p.due_date || null, in_dispute: p.in_dispute ?? l.in_dispute, observations: p.observations ?? l.observations };
  await q.query('UPDATE loans SET debtor_contact=$2, due_date=$3, in_dispute=$4, observations=$5 WHERE id=$1', [loanId, n.debtor_contact, n.due_date, n.in_dispute, n.observations]);
  await audit(q, ctx, 'pret', loanId, 'modification', { debtor_contact: l.debtor_contact, due_date: l.due_date, in_dispute: l.in_dispute, observations: l.observations }, n, null);
}

export { assertNotClosed };
