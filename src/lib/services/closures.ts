import { Queryable } from '../db';
import { summarize, countDenominations } from '../engine';
import { Cents, fromCents, toCents, formatMoney } from '../money';
import { uuid } from '../security';
import { addDays, frDate } from '../dates';
import { AppError, Ctx, audit, requirePerm } from './core';
import { balancesBefore, createTransaction, loadEngineTxs } from './transactions';

export const GAP_TREATMENTS: Record<string, string> = {
  manquant: 'Manquant à justifier',
  excedent: 'Excédent à justifier',
  erreur_saisie: 'Erreur de saisie',
  operation_non_enregistree: 'Opération non enregistrée',
  en_verification: 'Écart en cours de vérification',
};

export async function closurePreview(q: Queryable, ws: string, cashId: string, date: string) {
  const acc = await q.query<any>('SELECT * FROM cash_accounts WHERE id=$1 AND workspace_id=$2', [cashId, ws]);
  if (!acc.rows[0]) throw new AppError('Caisse introuvable', 404);
  const currency = acc.rows[0].currency.trim();
  const opening = (await balancesBefore(q, ws, 'cash', [cashId], date)).get(cashId) ?? 0n;
  const txs = await loadEngineTxs(q, ws, { from: date, to: date, status: 'valide', account_id: cashId });
  const s = summarize(opening, txs, new Set([cashId]), currency);
  const adjustments = s.excedents - s.manquants + s.regularisations;
  const prev = await q.query<any>(`SELECT closure_date, closing_balance FROM cash_closures WHERE cash_account_id=$1 AND status='validee' AND closure_date < $2::date ORDER BY closure_date DESC LIMIT 1`, [cashId, date]);
  const existing = await q.query<any>(`SELECT * FROM cash_closures WHERE cash_account_id=$1 AND closure_date=$2::date AND status<>'reouverte' ORDER BY validated_at DESC LIMIT 1`, [cashId, date]);
  const later = await q.query<any>(`SELECT closure_date FROM cash_closures WHERE cash_account_id=$1 AND status='validee' AND closure_date > $2::date ORDER BY closure_date DESC LIMIT 1`, [cashId, date]);
  const pending = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transactions t WHERE t.workspace_id=$1 AND t.status='en_attente' AND t.op_date::date=$2::date AND (t.source_id=$3 OR t.dest_id=$3)`, [ws, date, cashId]);
  return {
    account: { id: cashId, name: acc.rows[0].name, currency },
    date,
    opening: fromCents(opening),
    previous_closure: prev.rows[0] ? { date: prev.rows[0].closure_date, closing: prev.rows[0].closing_balance } : null,
    total_in: fromCents(s.total_entrees),
    total_out: fromCents(s.autres_decaissements + s.transferts_sortants),
    total_deposits: fromCents(s.depots_bancaires),
    manquants: fromCents(s.manquants),
    excedents: fromCents(s.excedents),
    adjustments: fromCents(adjustments),
    theoretical: fromCents(s.closing),
    tx_count: s.tx_count,
    pending_count: Number(pending.rows[0].n),
    existing: existing.rows[0] ?? null,
    locked_by_later: later.rows[0]?.closure_date ?? null,
    _theoreticalCents: s.closing,
    _parts: s,
  };
}

export interface ClosePayload {
  cash_account_id: string;
  date: string;
  denominations?: { value: string | number; count: number }[];
  physical?: string | number;
  gap_treatment?: string;
  gap_explanation?: string;
  observations?: string;
  confirm_adjustment?: boolean;
}

export async function closeDay(q: Queryable, ctx: Ctx, p: ClosePayload) {
  requirePerm(ctx, 'close');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) throw new AppError('Date de clôture invalide');
  const pv = await closurePreview(q, ctx.workspaceId, p.cash_account_id, p.date);
  if (pv.existing?.status === 'validee') throw new AppError(`La journée du ${frDate(p.date)} est déjà clôturée pour cette caisse`, 409);
  if (pv.locked_by_later) throw new AppError(`Une clôture postérieure (${frDate(pv.locked_by_later)}) est validée : rouvrez-la d'abord`, 409);
  const cur = pv.account.currency;
  let physical: Cents;
  const denoms = (p.denominations ?? []).filter((d) => Number(d.count) > 0);
  if (denoms.length) physical = countDenominations(denoms);
  else if (p.physical !== undefined && p.physical !== '') physical = toCents(p.physical as string);
  else throw new AppError('Saisissez le billetage ou le solde physique compté');
  if (physical < 0n) throw new AppError('Le solde physique ne peut pas être négatif');
  const theoretical = pv._theoreticalCents;
  const gap = physical - theoretical;
  let status: 'validee' | 'ecart_en_cours' = 'validee';
  let adjustmentTx: string | null = null;
  let closing = theoretical;
  let treatment: string | null = null;

  if (gap !== 0n) {
    treatment = p.gap_treatment ?? '';
    if (!GAP_TREATMENTS[treatment]) throw new AppError(`Écart de ${formatMoney(gap, cur, { sign: true })} constaté : choisissez le traitement de l'écart`, 422, 'GAP_TREATMENT_REQUIRED');
    if (!p.gap_explanation || p.gap_explanation.trim().length < 3) throw new AppError("L'explication de l'écart est obligatoire", 422);
    if (treatment === 'manquant' || treatment === 'excedent') {
      if (treatment === 'manquant' && gap > 0n) throw new AppError('Le solde physique est supérieur au solde théorique : il s’agit d’un excédent, pas d’un manquant');
      if (treatment === 'excedent' && gap < 0n) throw new AppError('Le solde physique est inférieur au solde théorique : il s’agit d’un manquant, pas d’un excédent');
      if (!p.confirm_adjustment) throw new AppError("Confirmez explicitement l'enregistrement de l'ajustement : aucun écart n'est régularisé automatiquement", 422, 'CONFIRM_REQUIRED');
      const amt = gap < 0n ? -gap : gap;
      const res = await createTransaction(q, { ...ctx, perms: [...ctx.perms, 'write'] }, {
        op_date: `${p.date}T23:59`,
        op_type: treatment,
        amount: fromCents(amt),
        currency: cur,
        source_kind: 'cash', source_id: p.cash_account_id,
        dest_kind: 'cash', dest_id: p.cash_account_id,
        label: `${treatment === 'manquant' ? 'Manquant' : 'Excédent'} constaté à la clôture du ${frDate(p.date)}`,
        observations: p.gap_explanation,
        status: 'valide',
      }, { force: true });
      adjustmentTx = res.id;
      closing = physical;
    } else {
      status = 'ecart_en_cours';
    }
  }

  // Les clôtures antérieures non résolues de la même journée sont remplacées
  await q.query(`UPDATE cash_closures SET status='reouverte', reopened_by=$3, reopened_at=now(), reopen_reason='Remplacée par une nouvelle clôture' WHERE cash_account_id=$1 AND closure_date=$2::date AND status='ecart_en_cours'`, [p.cash_account_id, p.date, ctx.userId]);
  const id = uuid();
  const parts = pv._parts;
  await q.query(
    `INSERT INTO cash_closures (id, workspace_id, cash_account_id, closure_date, opening_balance, total_in, total_out, total_deposits, adjustments,
       theoretical_balance, physical_balance, gap, gap_treatment, gap_explanation, observations, denominations, status, adjustment_transaction_id, closing_balance, validated_by)
     VALUES ($1,$2,$3,$4::date,$5::numeric,$6::numeric,$7::numeric,$8::numeric,$9::numeric,$10::numeric,$11::numeric,$12::numeric,$13,$14,$15,$16,$17,$18,$19::numeric,$20)`,
    [id, ctx.workspaceId, p.cash_account_id, p.date, pv.opening, fromCents(parts.total_entrees), fromCents(parts.autres_decaissements + parts.transferts_sortants),
      fromCents(parts.depots_bancaires), pv.adjustments, fromCents(theoretical), fromCents(physical), fromCents(gap), treatment, p.gap_explanation ?? null,
      p.observations ?? null, JSON.stringify(denoms), status, adjustmentTx, fromCents(closing), ctx.userId],
  );
  await audit(q, ctx, 'cloture', id, 'cloture_journee', undefined, { caisse: pv.account.name, date: p.date, theorique: fromCents(theoretical), physique: fromCents(physical), ecart: fromCents(gap), traitement: treatment, statut: status }, p.gap_explanation ?? null);
  return { id, status, gap: fromCents(gap), closing: fromCents(closing), next_opening: fromCents(closing), next_date: addDays(p.date, 1), adjustment_transaction_id: adjustmentTx };
}

export async function reopenClosure(q: Queryable, ctx: Ctx, closureId: string, reason: string) {
  requirePerm(ctx, 'reopen');
  if (!reason || reason.trim().length < 5) throw new AppError('Le motif de réouverture est obligatoire (5 caractères minimum)');
  const r = await q.query<any>('SELECT * FROM cash_closures WHERE id=$1 AND workspace_id=$2', [closureId, ctx.workspaceId]);
  const c = r.rows[0];
  if (!c) throw new AppError('Clôture introuvable', 404);
  if (c.status === 'reouverte') throw new AppError('Clôture déjà rouverte');
  const later = await q.query<any>(`SELECT closure_date FROM cash_closures WHERE cash_account_id=$1 AND status='validee' AND closure_date > $2::date LIMIT 1`, [c.cash_account_id, c.closure_date]);
  if (later.rows[0]) throw new AppError(`Rouvrez d'abord la clôture postérieure du ${frDate(later.rows[0].closure_date)}`, 409);
  await q.query(`UPDATE cash_closures SET status='reouverte', reopened_by=$2, reopened_at=now(), reopen_reason=$3 WHERE id=$1`, [closureId, ctx.userId, reason.trim()]);
  await audit(q, ctx, 'cloture', closureId, 'reouverture', { status: c.status }, { status: 'reouverte' }, reason.trim());
}

export async function listClosures(q: Queryable, ws: string, cashId?: string) {
  const r = await q.query<any>(
    `SELECT c.*, a.name AS account_name, a.currency, u.full_name AS validated_by_name, t.number AS adjustment_number
     FROM cash_closures c JOIN cash_accounts a ON a.id=c.cash_account_id
     LEFT JOIN users u ON u.id=c.validated_by LEFT JOIN transactions t ON t.id=c.adjustment_transaction_id
     WHERE c.workspace_id=$1 AND ($2::uuid IS NULL OR c.cash_account_id=$2::uuid)
     ORDER BY c.closure_date DESC, c.validated_at DESC LIMIT 200`,
    [ws, cashId ?? null],
  );
  return r.rows.map((x) => ({ ...x, currency: x.currency.trim() }));
}
