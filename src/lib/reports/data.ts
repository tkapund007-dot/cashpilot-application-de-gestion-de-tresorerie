/**
 * Construction des données de rapport.
 * Les rapports proviennent EXCLUSIVEMENT des opérations enregistrées et validées :
 * aucune transaction, justification ou appréciation n'est inventée. Les observations
 * automatiques sont des constats chiffrés dérivés des données ; les commentaires libres
 * proviennent uniquement de la saisie de l'utilisateur.
 */
import { Queryable } from '../db';
import { Cents, abs, convert, divide, formatMoney, fromCents } from '../money';
import { frDate, frPeriod, previousPeriod, todayLocal, nowLocal, periodRange, PeriodKey } from '../dates';
import { opLabel, JUSTIF_LABELS } from '../optypes';
import { BUCKET_LABELS, CashFlowSummary } from '../engine';
import { chartsData, counterpartyLabel, getFullSummary, loansOverview } from '../services/analytics';
import { listClosures, GAP_TREATMENTS } from '../services/closures';
import { AppError, getSettings } from '../services/core';
import { rateAt } from '../services/accounts';

export type ReportType = 'synthetique' | 'detaille' | 'hierarchie' | 'whatsapp' | 'periodique';
export const REPORT_LABELS: Record<ReportType, string> = {
  synthetique: 'Rapport synthétique',
  detaille: 'Rapport détaillé',
  hierarchie: 'Note financière à la hiérarchie',
  whatsapp: 'Résumé WhatsApp',
  periodique: 'Rapport périodique',
};

export interface ReportParams {
  type: ReportType;
  from: string;
  to: string;
  currency: string;
  cash_ids?: string[];
  object?: string;
  observations?: string;
  conclusion?: string;
  recipient?: string;
  author?: string;
  consolidate?: boolean;
}

export interface JournalLine {
  n: number;
  date: string;
  number: string;
  label: string;
  beneficiary: string;
  type: string;
  bucket: string;
  in: Cents;
  out: Cents;
  balance: Cents;
  justification: string;
}

export interface ReportData {
  params: ReportParams;
  title: string;
  period: string;
  generatedAt: string;
  workspace: { name: string; is_demo: boolean };
  settings: Awaited<ReturnType<typeof getSettings>>['report'];
  s: CashFlowSummary;
  prev: CashFlowSummary | null;
  prevPeriod: string | null;
  physical: { declared: Cents | null; gap: Cents | null; date: string | null; status: string | null };
  receivables: Cents;
  bankTheoretical: Cents;
  journal: JournalLine[];
  deposits: { date: string; number: string; bank: string; amount: Cents; reference: string; confirmed: boolean }[];
  categories: { name: string; amount: Cents; pct: number }[];
  allocation: { name: string; value: number; pct: number }[];
  loans: { debtor: string; date: string; due: string; principal: Cents; repaid: Cents; remaining: Cents; status: string }[];
  unjustified: { number: string; date: string; label: string; amount: Cents; status: string }[];
  closures: { date: string; account: string; theoretical: string; physical: string; gap: string; treatment: string; status: string }[];
  pendingCount: number;
  autoObservations: string[];
  attention: string[];
  toRegularize: string[];
  consolidated: { currency: string; closing: Cents; rate: string | null; rateDate: string | null; converted: Cents | null }[] | null;
  referenceCurrency: string;
  charts: Awaited<ReturnType<typeof chartsData>>;
}

export async function buildReport(q: Queryable, ws: string, p: ReportParams): Promise<ReportData> {
  const settings = await getSettings(q, ws);
  const w = (await q.query<any>('SELECT name, is_demo, reference_currency FROM workspaces WHERE id=$1', [ws])).rows[0];
  const full = await getFullSummary(q, ws, { from: p.from, to: p.to, currency: p.currency, cash_ids: p.cash_ids });
  const s = full.summary;
  let prev: CashFlowSummary | null = null;
  let prevPeriod: string | null = null;
  if (p.type === 'periodique' || p.type === 'detaille') {
    const pp = previousPeriod(p.from, p.to);
    prev = (await getFullSummary(q, ws, { from: pp.from, to: pp.to, currency: p.currency, cash_ids: p.cash_ids })).summary;
    prevPeriod = frPeriod(pp.from, pp.to);
  }
  const charts = await chartsData(q, ws, full, p.from, p.to);

  // Journal chronologique avec solde progressif
  let bal = s.opening;
  const journal: JournalLine[] = s.movements.filter((m) => m.bucket !== 'interne').map((m, i) => {
    bal += m.delta;
    return {
      n: i + 1,
      date: m.tx.op_date,
      number: m.tx.number,
      label: m.tx.label,
      beneficiary: m.tx.beneficiary_name || (m.bucket === 'depots_bancaires' ? counterpartyLabel(m, full.bankNames) : ''),
      type: opLabel(m.tx.op_type),
      bucket: BUCKET_LABELS[m.bucket],
      in: m.delta > 0n ? m.delta : 0n,
      out: m.delta < 0n ? -m.delta : 0n,
      balance: bal,
      justification: JUSTIF_LABELS[m.tx.justification_status ?? 'non_justifie'],
    };
  });
  const txRow = new Map(full.txs.map((t) => [t.id, t.row]));
  const deposits = s.movements.filter((m) => m.bucket === 'depots_bancaires').map((m) => ({
    date: m.tx.op_date, number: m.tx.number, bank: counterpartyLabel(m, full.bankNames), amount: abs(m.delta),
    reference: txRow.get(m.tx.id)?.reference ?? '', confirmed: !!txRow.get(m.tx.id)?.deposit_confirmed,
  }));
  const totalCat = charts.expensesByCategory.reduce((a, c) => a + c.value, 0);
  const categories = charts.expensesByCategory.map((c) => ({ name: c.name, amount: BigInt(Math.round(c.value * 100)), pct: c.pct }));
  const loansAll = await loansOverview(q, ws, p.to, p.currency);
  const loans = loansAll.filter((l) => !l.cancelled).map((l) => ({ debtor: l.debtor_name, date: l.loan_date, due: l.due_date ?? '', principal: l.principal, repaid: l.repaid + l.regularized, remaining: l.remaining, status: l.status_label }));
  const unjustified = s.movements.filter((m) => m.delta < 0n && m.bucket !== 'interne' && m.tx.justification_status !== 'justifie').map((m) => ({
    number: m.tx.number, date: m.tx.op_date, label: m.tx.label, amount: abs(m.delta), status: JUSTIF_LABELS[m.tx.justification_status ?? 'non_justifie'],
  }));
  const closuresAll = await listClosures(q, ws);
  const scopeIds = new Set(full.scope.map((x) => x.id));
  const closures = closuresAll.filter((c) => scopeIds.has(c.cash_account_id) && c.closure_date >= p.from && c.closure_date <= p.to && c.status !== 'reouverte').map((c) => ({
    date: c.closure_date, account: c.account_name, theoretical: c.theoretical_balance, physical: c.physical_balance, gap: c.gap,
    treatment: c.gap_treatment ? GAP_TREATMENTS[c.gap_treatment] : '—', status: c.status === 'validee' ? 'Validée' : 'Écart en cours',
  }));
  const pend = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transactions WHERE workspace_id=$1 AND status='en_attente' AND currency=$2 AND op_date >= $3::date AND op_date < ($4::date + 1)`, [ws, p.currency, p.from, p.to]);
  const cur = p.currency;
  const fm = (c: Cents) => formatMoney(c, cur);

  // Constats factuels (dérivés des données uniquement)
  const auto: string[] = [];
  auto.push(`Les ressources de la période s'élèvent à ${fm(s.fonds_a_gerer)}, dont un solde d'ouverture de ${fm(s.opening)} et ${fm(s.total_entrees)} d'entrées.`);
  if (s.depots_bancaires > 0n) auto.push(`Les dépôts bancaires totalisent ${fm(s.depots_bancaires)} (${deposits.length} versement(s)).`);
  if (s.autres_decaissements > 0n) auto.push(`Les autres décaissements s'élèvent à ${fm(s.autres_decaissements)}${s.prets_accordes > 0n ? `, dont ${fm(s.prets_accordes)} de prêts constituant des créances à recouvrer` : ''}.`);
  if (s.manquants > 0n) auto.push(`Un manquant de caisse de ${fm(s.manquants)} a été enregistré et reste présenté séparément des dépenses.`);
  if (s.excedents > 0n) auto.push(`Un excédent de caisse de ${fm(s.excedents)} a été enregistré.`);
  auto.push(`Le solde final théorique en espèces s'établit à ${fm(s.closing)}.`);
  if (full.physical.declared !== null) auto.push(`Le dernier comptage physique (${frDate(full.physical.date)}) s'élève à ${fm(full.physical.declared)}, soit un écart de ${formatMoney(full.physical.gap ?? 0n, cur, { sign: true })}.`);
  if (!s.check_ok) auto.push('ATTENTION : l’égalité ressources = emplois n’est pas vérifiée. Contrôlez les saisies.');

  const attention: string[] = [];
  if (s.manquants > 0n) attention.push(`Manquant de ${fm(s.manquants)} à justifier.`);
  if (unjustified.length) attention.push(`${unjustified.length} décaissement(s) sans justificatif complet pour un total de ${fm(unjustified.reduce((a, u) => a + u.amount, 0n))}.`);
  if (full.receivables > 0n) attention.push(`Créances restant à recouvrer : ${fm(full.receivables)}.`);
  const overdue = loansAll.filter((l) => l.status === 'en_retard');
  if (overdue.length) attention.push(`${overdue.length} créance(s) échue(s) non recouvrée(s).`);
  const unconfirmed = deposits.filter((d) => !d.confirmed);
  if (unconfirmed.length) attention.push(`${unconfirmed.length} dépôt(s) bancaire(s) non encore confirmé(s) par relevé ou bordereau.`);
  if (pend.rows[0].n > 0) attention.push(`${pend.rows[0].n} opération(s) en attente de validation, non intégrée(s) aux soldes.`);
  if (closures.some((c) => c.status !== 'Validée')) attention.push('Un écart de rapprochement de caisse est en cours de traitement.');

  const toRegularize: string[] = [];
  for (const m of s.movements.filter((x) => x.bucket === 'manquants' && x.tx.justification_status !== 'justifie')) toRegularize.push(`${m.tx.number} — ${m.tx.label} : ${fm(abs(m.delta))}`);
  for (const u of unjustified.filter((x) => !x.label.toLowerCase().includes('manquant')).slice(0, 15)) toRegularize.push(`${u.number} — ${u.label} : ${fm(u.amount)} (${u.status.toLowerCase()})`);

  // Consolidation multidevise (avec indication des taux)
  let consolidated: ReportData['consolidated'] = null;
  const ref = w.reference_currency.trim();
  if (p.consolidate) {
    consolidated = [];
    for (const c of ['USD', 'CDF', 'EUR']) {
      const fs = (await getFullSummary(q, ws, { from: p.from, to: p.to, currency: c })).summary;
      if (fs.closing === 0n && fs.tx_count === 0) continue;
      const r = await rateAt(q, ws, c, ref, p.to);
      consolidated.push({
        currency: c,
        closing: fs.closing,
        rate: r ? (r.inverse ? `1 ${ref} = ${r.rate} ${c}` : `1 ${c} = ${r.rate} ${ref}`) : null,
        rateDate: r?.date ?? null,
        converted: r ? (r.inverse ? divide(fs.closing, r.rate) : convert(fs.closing, r.rate)) : null,
      });
    }
  }

  return {
    params: p,
    title: REPORT_LABELS[p.type],
    period: frPeriod(p.from, p.to),
    generatedAt: nowLocal(),
    workspace: { name: w.name, is_demo: w.is_demo },
    settings: { ...settings.report, recipient: p.recipient || settings.report.recipient, author: p.author || settings.report.author },
    s, prev, prevPeriod,
    physical: full.physical,
    receivables: full.receivables,
    bankTheoretical: full.bankTheoretical,
    journal, deposits, categories,
    allocation: charts.allocation as any,
    loans, unjustified, closures,
    pendingCount: pend.rows[0].n,
    autoObservations: auto, attention, toRegularize,
    consolidated, referenceCurrency: ref,
    charts,
  };
}

/** Lignes du tableau récapitulatif (communes à tous les formats). */
export function summaryRows(d: ReportData): { label: string; value: Cents; prev?: Cents; bold?: boolean; indent?: boolean }[] {
  const s = d.s, p = d.prev;
  const rows = [
    { label: "Solde d'ouverture (solde initial)", value: s.opening, prev: p?.opening },
    { label: 'Entrées externes', value: s.entrees_externes, prev: p?.entrees_externes, indent: true },
    { label: 'Recouvrements de créances', value: s.recouvrements, prev: p?.recouvrements, indent: true },
    { label: 'Retraits bancaires et transferts entrants', value: s.retraits_bancaires + s.transferts_entrants, prev: p ? p.retraits_bancaires + p.transferts_entrants : undefined, indent: true },
    { label: 'Total des entrées', value: s.total_entrees, prev: p?.total_entrees, bold: true },
    { label: 'TOTAL DES RESSOURCES', value: s.fonds_a_gerer, prev: p?.fonds_a_gerer, bold: true },
    { label: 'Dépôts bancaires', value: s.depots_bancaires, prev: p?.depots_bancaires },
    { label: 'Dépenses effectives', value: s.depenses_effectives, prev: p?.depenses_effectives, indent: true },
    { label: 'Prêts accordés (créances)', value: s.prets_accordes, prev: p?.prets_accordes, indent: true },
    { label: 'Autres décaissements', value: s.autres_decaissements, prev: p?.autres_decaissements, bold: true },
    { label: 'Transferts sortants', value: s.transferts_sortants, prev: p?.transferts_sortants },
    { label: 'Manquants de caisse', value: s.manquants, prev: p?.manquants },
    { label: 'Excédents de caisse', value: s.excedents, prev: p?.excedents },
    { label: 'Régularisations (net)', value: s.regularisations, prev: p?.regularisations },
    { label: 'SOLDE FINAL DISPONIBLE (espèces)', value: s.closing, prev: p?.closing, bold: true },
  ];
  return rows.filter((r) => r.bold || r.value !== 0n || (r.prev !== undefined && r.prev !== 0n) || r.label.startsWith("Solde d'ouverture"));
}

export function variation(cur: Cents, prev?: Cents): string {
  if (prev === undefined) return '';
  if (prev === 0n) return cur === 0n ? '0 %' : 'n.s.';
  const pct = Number(((cur - prev) * 10000n) / (prev < 0n ? -prev : prev)) / 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1).replace('.', ',')} %`;
}

export { fromCents, todayLocal };

export function resolveParams(b: any): ReportParams {
  const r = b.period && b.period !== 'custom' ? periodRange(b.period as PeriodKey, todayLocal()) : { from: b.from, to: b.to || b.from };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(r.to ?? '')) throw new AppError('Période invalide');
  return { type: b.type || 'synthetique', from: r.from, to: r.to, currency: (b.currency || 'USD').toUpperCase(), cash_ids: b.cash_ids, object: b.object, observations: b.observations, conclusion: b.conclusion, recipient: b.recipient, author: b.author, consolidate: !!b.consolidate };
}
