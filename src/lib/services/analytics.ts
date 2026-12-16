import { Queryable } from '../db';
import { summarize, CashFlowSummary, BUCKET_LABELS, loanStatus, LOAN_STATUS_LABELS, Movement, EngineTx } from '../engine';
import { Cents, toCents, fromCents, centsToNumber, formatMoney, abs } from '../money';
import { addDays, daysBetween, todayLocal, frDate, previousPeriod } from '../dates';
import { opLabel } from '../optypes';
import { balancesBefore, loadEngineTxs, rowDate, TxFilters } from './transactions';
import { getSettings } from './core';

export interface SummaryOptions {
  from: string;
  to: string;
  currency: string;
  cash_ids?: string[];
  filters?: Pick<TxFilters, 'beneficiary' | 'category_id' | 'project'>;
}

export interface FullSummary {
  summary: CashFlowSummary;
  scope: { id: string; name: string }[];
  txs: (EngineTx & { row: any })[];
  categoryNames: Map<string, string>;
  bankNames: Map<string, string>;
  physical: { declared: Cents | null; gap: Cents | null; date: string | null; status: string | null };
  unjustified: number;
  pending: number;
  receivables: Cents;
  bankTheoretical: Cents;
  filtered: boolean;
}

export async function getFullSummary(q: Queryable, ws: string, o: SummaryOptions): Promise<FullSummary> {
  const cashRows = await q.query<any>('SELECT id, name FROM cash_accounts WHERE workspace_id=$1 AND currency=$2 ORDER BY name', [ws, o.currency]);
  const scopeRows = o.cash_ids?.length ? cashRows.rows.filter((r) => o.cash_ids!.includes(r.id)) : cashRows.rows;
  const scope = new Set<string>(scopeRows.map((r) => r.id));
  const openings = await balancesBefore(q, ws, 'cash', [...scope], o.from);
  const opening = [...openings.values()].reduce((a, b) => a + b, 0n);
  const filtered = !!(o.filters?.beneficiary || o.filters?.category_id || o.filters?.project);
  const txs = await loadEngineTxs(q, ws, { from: o.from, to: o.to, status: 'valide', ...(o.filters ?? {}) });
  const summary = summarize(opening, txs, scope, o.currency);

  const cats = await q.query<any>('SELECT c.id, COALESCE(p.name, c.name) AS top FROM categories c LEFT JOIN categories p ON p.id=c.parent_id WHERE c.workspace_id=$1', [ws]);
  const categoryNames = new Map<string, string>(cats.rows.map((r) => [r.id, r.top]));
  const banks = await q.query<any>('SELECT id, bank_name, account_label, is_tracked FROM bank_accounts WHERE workspace_id=$1', [ws]);
  const bankNames = new Map<string, string>(banks.rows.map((r) => [r.id, r.bank_name]));

  const cl = await q.query<any>(
    `SELECT closure_date, physical_balance, gap, status FROM cash_closures
     WHERE workspace_id=$1 AND cash_account_id = ANY($2::uuid[]) AND closure_date BETWEEN $3::date AND $4::date AND status<>'reouverte'
     ORDER BY closure_date DESC, validated_at DESC`,
    [ws, [...scope], o.from, o.to],
  );
  let physical: FullSummary['physical'] = { declared: null, gap: null, date: null, status: null };
  if (cl.rows.length) {
    const last = cl.rows[0].closure_date;
    const same = cl.rows.filter((r) => r.closure_date === last);
    physical = {
      declared: same.reduce((a, r) => a + toCents(r.physical_balance), 0n),
      gap: same.reduce((a, r) => a + toCents(r.gap), 0n),
      date: last,
      status: same.some((r) => r.status === 'ecart_en_cours') ? 'ecart_en_cours' : 'validee',
    };
  }
  const unjustified = summary.movements.filter((m) => m.tx.justification_status !== 'justifie' && m.delta < 0n && m.bucket !== 'interne').length;
  const pend = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transactions WHERE workspace_id=$1 AND status='en_attente' AND currency=$2`, [ws, o.currency]);
  const loans = await loansOverview(q, ws, o.to, o.currency);
  const receivables = loans.reduce((a, l) => a + l.remaining, 0n);
  const bankIds = banks.rows.filter((b) => b.is_tracked).map((b) => b.id);
  const bankCur = await q.query<any>('SELECT id FROM bank_accounts WHERE workspace_id=$1 AND currency=$2 AND is_tracked', [ws, o.currency]);
  const bankBal = await balancesBefore(q, ws, 'bank', bankCur.rows.map((r) => r.id).filter((id) => bankIds.includes(id)), addDays(o.to, 1));
  const bankTheoretical = [...bankBal.values()].reduce((a, b) => a + b, 0n);

  return { summary, scope: scopeRows, txs, categoryNames, bankNames, physical, unjustified, pending: Number(pend.rows[0].n), receivables, bankTheoretical, filtered };
}

export function counterpartyLabel(m: Movement, bankNames: Map<string, string>): string {
  if (m.tx.third_party_bank) return m.tx.third_party_bank;
  if (m.counterpartRef && bankNames.has(m.counterpartRef)) return bankNames.get(m.counterpartRef)!;
  return 'Banque non précisée';
}

/** KPI sérialisables (chaînes décimales). */
export function kpis(f: FullSummary) {
  const s = f.summary;
  const c = (x: Cents) => fromCents(x);
  return {
    currency: s.currency,
    opening: c(s.opening),
    entrees_externes: c(s.entrees_externes),
    recouvrements: c(s.recouvrements),
    retraits_bancaires: c(s.retraits_bancaires),
    transferts_entrants: c(s.transferts_entrants),
    total_entrees: c(s.total_entrees),
    fonds_a_gerer: c(s.fonds_a_gerer),
    depenses_effectives: c(s.depenses_effectives),
    depots_bancaires: c(s.depots_bancaires),
    prets_accordes: c(s.prets_accordes),
    autres_decaissements: c(s.autres_decaissements),
    transferts_sortants: c(s.transferts_sortants),
    transferts_total: c(s.transferts_sortants + s.transferts_entrants + s.retraits_bancaires),
    total_sorties: c(s.total_sorties),
    remboursements_recus: c(s.recouvrements),
    manquants: c(s.manquants),
    excedents: c(s.excedents),
    regularisations: c(s.regularisations),
    closing: c(s.closing),
    physical: f.physical.declared === null ? null : c(f.physical.declared),
    physical_date: f.physical.date,
    gap: f.physical.gap === null ? null : c(f.physical.gap),
    receivables: c(f.receivables),
    bank_theoretical: c(f.bankTheoretical),
    tx_count: s.tx_count,
    unjustified: f.unjustified,
    pending: f.pending,
    check_ok: s.check_ok,
    filtered: f.filtered,
  };
}

/** Données des 9 graphiques. */
export async function chartsData(q: Queryable, ws: string, f: FullSummary, from: string, to: string) {
  const s = f.summary;
  const n = centsToNumber;
  // 1. Dépenses effectives par catégorie
  const byCat = new Map<string, Cents>();
  for (const m of s.movements.filter((x) => x.bucket === 'depenses_effectives')) {
    const exp = m.tx.entries.find((e) => e.account_kind === 'expense');
    const name = (exp?.account_ref && f.categoryNames.get(exp.account_ref)) || 'Sans catégorie';
    byCat.set(name, (byCat.get(name) ?? 0n) + abs(m.delta));
  }
  const totalExp = [...byCat.values()].reduce((a, b) => a + b, 0n);
  const expensesByCategory = [...byCat.entries()].sort((a, b) => (b[1] > a[1] ? 1 : -1)).map(([name, v]) => ({ name, value: n(v), pct: totalExp ? Number((v * 10000n) / totalExp) / 100 : 0 }));

  // 2. Répartition des fonds (sans double comptage) : emplois + solde final = ressources + excédents/régularisations
  const allocation = [
    { name: 'Dépôts bancaires', key: 'depots_bancaires', value: n(s.depots_bancaires) },
    { name: 'Dépenses effectives', key: 'depenses_effectives', value: n(s.depenses_effectives) },
    { name: 'Prêts accordés (créances)', key: 'prets_accordes', value: n(s.prets_accordes) },
    { name: 'Transferts sortants', key: 'transferts_sortants', value: n(s.transferts_sortants) },
    { name: 'Manquants', key: 'manquants', value: n(s.manquants) },
    { name: 'Solde final en espèces', key: 'closing', value: n(s.closing > 0n ? s.closing : 0n) },
  ].filter((x) => x.value > 0);
  const allocTotal = allocation.reduce((a, x) => a + x.value, 0);
  allocation.forEach((x: any) => (x.pct = allocTotal ? Math.round((x.value / allocTotal) * 10000) / 100 : 0));

  // 3 & 4 & 8. Séries journalières
  const days: string[] = [];
  const span = Math.min(daysBetween(from, to), 400);
  for (let i = 0; i <= span; i++) days.push(addDays(from, i));
  const daily = new Map(days.map((d) => [d, { date: d, label: frDate(d).slice(0, 5), entrees: 0n, sorties: 0n, manquants: 0n, excedents: 0n, solde: 0n }]));
  for (const m of s.movements) {
    const d = daily.get(m.tx.op_date.slice(0, 10));
    if (!d) continue;
    if (m.bucket === 'manquants') d.manquants += abs(m.delta);
    else if (m.bucket === 'excedents') d.excedents += abs(m.delta);
    else if (m.bucket === 'regularisations' || m.bucket === 'interne') { /* hors flux */ }
    else if (m.delta > 0n) d.entrees += m.delta;
    else d.sorties += -m.delta;
  }
  let bal = s.opening;
  const byDayNet = new Map<string, Cents>();
  for (const m of s.movements) byDayNet.set(m.tx.op_date.slice(0, 10), (byDayNet.get(m.tx.op_date.slice(0, 10)) ?? 0n) + m.delta);
  const series = days.map((d) => {
    bal += byDayNet.get(d) ?? 0n;
    const x = daily.get(d)!;
    return { date: d, label: x.label, entrees: n(x.entrees), sorties: n(x.sorties), manquants: n(x.manquants), excedents: n(x.excedents), solde: n(bal) };
  });

  // 5. Dépôts par banque
  const byBank = new Map<string, Cents>();
  for (const m of s.movements.filter((x) => x.bucket === 'depots_bancaires')) {
    const k = counterpartyLabel(m, f.bankNames);
    byBank.set(k, (byBank.get(k) ?? 0n) + abs(m.delta));
  }
  const totDep = s.depots_bancaires;
  const depositsByBank = [...byBank.entries()].sort((a, b) => (b[1] > a[1] ? 1 : -1)).map(([name, v]) => ({ name, value: n(v), pct: totDep ? Number((v * 10000n) / totDep) / 100 : 0 }));

  // 6. Top 10 bénéficiaires des décaissements
  const byBen = new Map<string, Cents>();
  for (const m of s.movements.filter((x) => x.delta < 0n && x.bucket !== 'manquants' && x.bucket !== 'regularisations')) {
    const k = m.tx.beneficiary_name || (m.bucket === 'depots_bancaires' ? counterpartyLabel(m, f.bankNames) : 'Non précisé');
    byBen.set(k, (byBen.get(k) ?? 0n) + abs(m.delta));
  }
  const topBeneficiaries = [...byBen.entries()].sort((a, b) => (b[1] > a[1] ? 1 : -1)).slice(0, 10).map(([name, v]) => ({ name, value: n(v) }));

  // 7. Créances
  const loans = await loansOverview(q, ws, to, s.currency);
  const loansChart = {
    accorde: n(loans.reduce((a, l) => a + l.principal, 0n)),
    rembourse: n(loans.reduce((a, l) => a + l.repaid + l.regularized, 0n)),
    restant: n(loans.reduce((a, l) => a + l.remaining, 0n)),
  };

  // 9. Cascade
  const steps: { name: string; delta: Cents; total?: boolean }[] = [
    { name: "Solde d'ouverture", delta: s.opening, total: true },
    { name: 'Entrées externes', delta: s.entrees_externes },
    { name: 'Recouvrements', delta: s.recouvrements },
    { name: 'Retraits & transferts entrants', delta: s.retraits_bancaires + s.transferts_entrants },
    { name: 'Dépôts bancaires', delta: -s.depots_bancaires },
    { name: 'Dépenses effectives', delta: -s.depenses_effectives },
    { name: 'Prêts accordés', delta: -s.prets_accordes },
    { name: 'Transferts sortants', delta: -s.transferts_sortants },
    { name: 'Manquants', delta: -s.manquants },
    { name: 'Excédents', delta: s.excedents },
    { name: 'Régularisations', delta: s.regularisations },
  ].filter((x) => x.total || x.delta !== 0n);
  let run = 0n;
  const waterfall = steps.map((st) => {
    if (st.total) {
      run = st.delta;
      return { name: st.name, base: 0, value: n(st.delta), delta: n(st.delta), kind: 'total' };
    }
    const start = run;
    run += st.delta;
    const lo = start < run ? start : run;
    return { name: st.name, base: n(lo), value: n(abs(st.delta)), delta: n(st.delta), kind: st.delta >= 0n ? 'up' : 'down' };
  });
  waterfall.push({ name: 'Solde final', base: 0, value: n(s.closing), delta: n(s.closing), kind: 'total' });

  return {
    expensesByCategory,
    allocation,
    series,
    depositsByBank,
    topBeneficiaries,
    loans: loansChart,
    waterfall,
    bases: {
      expensesByCategory: 'Dépenses effectives définitives (hors dépôts, prêts, transferts internes et manquants), opérations validées de la période.',
      allocation: "Emplois des ressources de la période (solde d'ouverture + entrées) : chaque mouvement n'est compté qu'une seule fois.",
      series: 'Entrées et sorties de caisse validées par jour (hors manquants/excédents, présentés à part).',
      balance: 'Solde théorique de caisse en fin de journée, calculé à partir des écritures validées.',
      depositsByBank: 'Dépôts bancaires effectués depuis les caisses sélectionnées (comptes suivis et comptes de tiers).',
      topBeneficiaries: 'Décaissements validés de la période regroupés par bénéficiaire.',
      loans: `Situation de l'ensemble des prêts en ${s.currency} au ${frDate(to)}.`,
      anomalies: 'Manquants et excédents de caisse enregistrés (validés) par jour.',
      waterfall: "Passage du solde d'ouverture au solde final par grande catégorie de mouvement.",
    },
  };
}

// ------------------------------------------------------------------
// Créances
// ------------------------------------------------------------------
export interface LoanView {
  id: string;
  debtor_name: string;
  debtor_contact: string | null;
  loan_date: string;
  due_date: string | null;
  currency: string;
  purpose: string | null;
  observations: string | null;
  in_dispute: boolean;
  principal: Cents;
  repaid: Cents;
  regularized: Cents;
  remaining: Cents;
  status: string;
  status_label: string;
  disbursement_tx: string | null;
  disbursement_number: string | null;
  cancelled: boolean;
}

export async function loansOverview(q: Queryable, ws: string, asOf?: string, currency?: string): Promise<LoanView[]> {
  const today = asOf ?? todayLocal();
  const r = await q.query<any>(
    `SELECT l.*, t.id AS tx_id, t.number AS tx_number, t.status AS tx_status,
      COALESCE((SELECT SUM(-e.amount) FROM transaction_entries e JOIN transactions rt ON rt.id=e.transaction_id
        WHERE e.account_kind='receivable' AND e.account_ref=l.id AND e.amount<0 AND rt.status='valide' AND rt.op_type<>'regularisation'
          AND rt.op_date < ($2::date + 1)),0) AS repaid,
      COALESCE((SELECT SUM(-e.amount) FROM transaction_entries e JOIN transactions rt ON rt.id=e.transaction_id
        WHERE e.account_kind='receivable' AND e.account_ref=l.id AND e.amount<0 AND rt.status='valide' AND rt.op_type='regularisation'
          AND rt.op_date < ($2::date + 1)),0) AS regularized
     FROM loans l LEFT JOIN transactions t ON t.loan_id=l.id AND t.op_type='pret_accorde'
     WHERE l.workspace_id=$1 AND ($3::text IS NULL OR l.currency=$3) AND l.loan_date <= $2::date
     ORDER BY l.loan_date DESC`,
    [ws, today, currency ?? null],
  );
  return r.rows
    .filter((x) => x.tx_status !== 'en_attente')
    .map((x) => {
      const principal = x.tx_status === 'annulee' ? 0n : toCents(x.principal);
      const repaid = toCents(x.repaid);
      const regularized = toCents(x.regularized);
      const st = loanStatus(principal, repaid, regularized, x.due_date, x.in_dispute, today);
      return {
        id: x.id, debtor_name: x.debtor_name, debtor_contact: x.debtor_contact, loan_date: x.loan_date, due_date: x.due_date,
        currency: x.currency.trim(), purpose: x.purpose, observations: x.observations, in_dispute: x.in_dispute,
        principal, repaid, regularized, remaining: st.remaining, status: x.tx_status === 'annulee' ? 'annule' : st.status,
        status_label: x.tx_status === 'annulee' ? 'Annulé' : LOAN_STATUS_LABELS[st.status],
        disbursement_tx: x.tx_id, disbursement_number: x.tx_number, cancelled: x.tx_status === 'annulee',
      };
    });
}

export function serializeLoan(l: LoanView) {
  return { ...l, principal: fromCents(l.principal), repaid: fromCents(l.repaid), regularized: fromCents(l.regularized), remaining: fromCents(l.remaining) };
}

// ------------------------------------------------------------------
// Alertes et contrôles
// ------------------------------------------------------------------
export interface Alert {
  level: 'danger' | 'warning' | 'info';
  type: string;
  title: string;
  detail: string;
  link?: string;
}

export async function computeAlerts(q: Queryable, ws: string): Promise<Alert[]> {
  const today = todayLocal();
  const settings = await getSettings(q, ws);
  const alerts: Alert[] = [];
  const cash = await q.query<any>('SELECT id, name, currency, opening_date FROM cash_accounts WHERE workspace_id=$1 AND is_active', [ws]);
  const bal = await balancesBefore(q, ws, 'cash', cash.rows.map((c) => c.id), addDays(today, 1));
  for (const c of cash.rows) {
    const cur = c.currency.trim();
    const th = settings.thresholds[cur];
    const b = bal.get(c.id) ?? 0n;
    if (b < 0n) alerts.push({ level: 'danger', type: 'solde_negatif', title: `Solde négatif — ${c.name}`, detail: `Solde théorique : ${formatMoney(b, cur)}. Vérifiez les saisies.`, link: '/caisses' });
    else if (th && b < toCents(th.low_cash) && b > 0n) alerts.push({ level: 'warning', type: 'solde_insuffisant', title: `Solde de caisse insuffisant — ${c.name}`, detail: `Solde théorique ${formatMoney(b, cur)} inférieur au seuil de ${formatMoney(toCents(th.low_cash), cur)}.`, link: '/caisses' });
  }

  // Dépenses importantes et plafonds journaliers (7 derniers jours)
  const from = addDays(today, -7);
  const big = await q.query<any>(`SELECT id, number, op_date, amount, currency, label, op_type FROM transactions WHERE workspace_id=$1 AND status='valide' AND op_date >= $2::date ORDER BY op_date DESC`, [ws, from]);
  const perDay = new Map<string, Cents>();
  for (const t of big.rows) {
    const cur = t.currency.trim();
    const th = settings.thresholds[cur];
    const isOut = !['reception_fonds', 'approvisionnement', 'remboursement_recu', 'recouvrement_pret', 'retrait_bancaire', 'restitution_fonds', 'autre_encaissement', 'excedent', 'regularisation', 'transfert_interne', 'depot_bancaire', 'manquant'].includes(t.op_type);
    if (!isOut || !th) continue;
    const a = toCents(t.amount);
    if (a >= toCents(th.large_expense)) alerts.push({ level: 'warning', type: 'depense_importante', title: `Dépense importante — ${t.number}`, detail: `${t.label} : ${formatMoney(a, cur)} le ${frDate(rowDate(t.op_date))}.`, link: `/journal?q=${t.number}` });
    const k = `${String(t.op_date).slice(0, 10)}|${cur}`;
    perDay.set(k, (perDay.get(k) ?? 0n) + a);
  }
  for (const [k, v] of perDay) {
    const [d, cur] = k.split('|');
    const th = settings.thresholds[cur];
    if (th && v > toCents(th.daily_ceiling)) alerts.push({ level: 'danger', type: 'plafond', title: `Plafond journalier dépassé — ${frDate(d)}`, detail: `Décaissements de ${formatMoney(v, cur)} pour un plafond de ${formatMoney(toCents(th.daily_ceiling), cur)}.`, link: `/journal?from=${d}&to=${d}` });
  }

  // Doublons potentiels (30 jours)
  const dups = await q.query<any>(
    `SELECT op_date::date AS d, amount, currency, op_type, COALESCE(lower(beneficiary_name),'') AS b, COUNT(*)::int AS n, MIN(number) AS first
     FROM transactions WHERE workspace_id=$1 AND status<>'annulee' AND op_date >= $2::date
     GROUP BY 1,2,3,4,5 HAVING COUNT(*) > 1`,
    [ws, addDays(today, -30)],
  );
  for (const d of dups.rows) alerts.push({ level: 'warning', type: 'doublon', title: `Transaction potentiellement dupliquée`, detail: `${d.n} opérations « ${opLabel(d.op_type)} » de ${formatMoney(toCents(d.amount), d.currency.trim())} le ${frDate(d.d)} (dont ${d.first}).`, link: `/journal?from=${d.d}&to=${d.d}` });

  // Sans justificatif
  const nj = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transactions WHERE workspace_id=$1 AND status='valide' AND justification_status IN ('non_justifie','partiel') AND op_type NOT IN ('reception_fonds','approvisionnement','transfert_interne','excedent','regularisation') AND amount >= $2::numeric`, [ws, settings.justification_min || '0']);
  if (nj.rows[0].n > 0) alerts.push({ level: 'info', type: 'sans_justificatif', title: `${nj.rows[0].n} opération(s) sans justificatif complet`, detail: 'Joignez les pièces (reçus, factures, bordereaux, décharges).', link: '/justificatifs' });

  // Créances
  const loans = await loansOverview(q, ws, today);
  for (const l of loans) {
    if (l.cancelled || l.remaining <= 0n || !l.due_date) continue;
    const dd = daysBetween(today, l.due_date);
    if (dd < 0) alerts.push({ level: 'danger', type: 'creance_echue', title: `Créance échue — ${l.debtor_name}`, detail: `${formatMoney(l.remaining, l.currency)} restant dû, échéance dépassée depuis ${-dd} jour(s) (${frDate(l.due_date)}).`, link: '/prets' });
    else if (dd <= settings.loan_due_days) alerts.push({ level: 'warning', type: 'creance_proche', title: `Échéance proche — ${l.debtor_name}`, detail: `${formatMoney(l.remaining, l.currency)} à recouvrer le ${frDate(l.due_date)} (dans ${dd} jour(s)).`, link: '/prets' });
  }

  // Manquants récents
  const mq = await q.query<any>(`SELECT number, amount, currency, op_date FROM transactions WHERE workspace_id=$1 AND status='valide' AND op_type='manquant' AND justification_status<>'justifie' ORDER BY op_date DESC LIMIT 10`, [ws]);
  for (const m of mq.rows) alerts.push({ level: 'danger', type: 'manquant', title: `Manquant de caisse à justifier — ${m.number}`, detail: `${formatMoney(toCents(m.amount), m.currency.trim())} constaté le ${frDate(rowDate(m.op_date))}.`, link: `/journal?q=${m.number}` });

  // Écarts de rapprochement non résolus
  const ec = await q.query<any>(`SELECT c.closure_date, c.gap, a.name, a.currency FROM cash_closures c JOIN cash_accounts a ON a.id=c.cash_account_id WHERE c.workspace_id=$1 AND c.status='ecart_en_cours'`, [ws]);
  for (const e of ec.rows) alerts.push({ level: 'danger', type: 'ecart', title: `Écart de rapprochement — ${e.name}`, detail: `Écart de ${formatMoney(toCents(e.gap), e.currency.trim())} au ${frDate(e.closure_date)}, en cours de traitement.`, link: '/rapprochement' });

  // Journées non clôturées (14 derniers jours, hors aujourd'hui)
  for (const c of cash.rows) {
    const days = await q.query<any>(
      `SELECT DISTINCT t.op_date::date AS d FROM transactions t JOIN transaction_entries e ON e.transaction_id=t.id
       WHERE t.workspace_id=$1 AND t.status='valide' AND e.account_kind='cash' AND e.account_ref=$2 AND t.op_date >= $3::date AND t.op_date < $4::date
         AND NOT EXISTS (SELECT 1 FROM cash_closures cc WHERE cc.cash_account_id=$2 AND cc.status='validee' AND cc.closure_date >= t.op_date::date)
       ORDER BY 1`,
      [ws, c.id, addDays(today, -14), today],
    );
    if (days.rows.length) alerts.push({ level: 'warning', type: 'journee_non_cloturee', title: `Journée non clôturée — ${c.name}`, detail: `${days.rows.length} journée(s) avec opérations non clôturée(s) : ${days.rows.map((r) => frDate(r.d)).join(', ')}.`, link: '/rapprochement' });
  }

  // Dépôts non confirmés
  const dep = await q.query<any>(`SELECT number, amount, currency, op_date FROM transactions WHERE workspace_id=$1 AND status='valide' AND op_type='depot_bancaire' AND NOT deposit_confirmed AND op_date < $2::date ORDER BY op_date`, [ws, addDays(today, -settings.deposit_confirm_days + 1)]);
  if (dep.rows.length) alerts.push({ level: 'warning', type: 'depot_non_confirme', title: `${dep.rows.length} dépôt(s) bancaire(s) non confirmé(s)`, detail: `Plus ancien : ${dep.rows[0].number} du ${frDate(rowDate(dep.rows[0].op_date))} (${formatMoney(toCents(dep.rows[0].amount), dep.rows[0].currency.trim())}).`, link: '/banques' });

  const pend = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transactions WHERE workspace_id=$1 AND status='en_attente'`, [ws]);
  if (pend.rows[0].n > 0) alerts.push({ level: 'info', type: 'en_attente', title: `${pend.rows[0].n} opération(s) en attente de validation`, detail: 'Les opérations en attente ne modifient pas le solde validé.', link: '/journal?status=en_attente' });

  const order = { danger: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => order[a.level] - order[b.level]);
}

export { BUCKET_LABELS, previousPeriod };
