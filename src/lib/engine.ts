/**
 * Moteur de calcul financier CashPilot.
 *
 * Principe : chaque opération validée produit des écritures en partie double
 * (somme nulle par devise). Les soldes sont TOUJOURS dérivés des écritures :
 * un mouvement ne peut donc jamais être compté deux fois, une opération en attente
 * ou annulée n'a aucun effet, et toute correction rétroactive se répercute
 * automatiquement sur tous les soldes postérieurs.
 */
import { Cents, convert, toCents } from './money';
import { OP_BY_CODE } from './optypes';

export type AccountKind = 'cash' | 'bank' | 'third_party_bank' | 'external' | 'expense' | 'receivable' | 'gap' | 'fx';

export interface Entry {
  account_kind: AccountKind;
  account_ref: string | null;
  currency: string;
  amount: Cents; // signé : + augmente le compte, - le diminue
}

export interface AccountInfo {
  id: string;
  kind: 'cash' | 'bank';
  currency: string;
  is_tracked?: boolean;
}

export interface TxInput {
  op_type: string;
  amount: Cents;
  currency: string;
  source_kind?: 'cash' | 'bank' | null;
  source_id?: string | null;
  dest_kind?: 'cash' | 'bank' | null;
  dest_id?: string | null;
  dest_amount?: Cents | null;
  exchange_rate?: string | null;
  category_id?: string | null;
  loan_id?: string | null;
  adjustment_sign?: number | null;
  third_party_bank?: string | null;
}

export class EngineError extends Error {}

function acc(accounts: Map<string, AccountInfo>, kind: 'cash' | 'bank' | null | undefined, id: string | null | undefined, role: string): AccountInfo {
  if (!kind || !id) throw new EngineError(`${role} obligatoire pour ce type d'opération`);
  const a = accounts.get(id);
  if (!a || a.kind !== kind) throw new EngineError(`${role} introuvable`);
  return a;
}

function sameCurrency(a: AccountInfo, currency: string, role: string) {
  if (a.currency !== currency) {
    throw new EngineError(`${role} en ${a.currency} : l'opération doit être saisie en ${a.currency} (utilisez un transfert interne avec taux de change pour convertir)`);
  }
}

function e(account_kind: AccountKind, account_ref: string | null | undefined, currency: string, amount: Cents): Entry {
  return { account_kind, account_ref: account_ref ?? null, currency, amount };
}

/** Génère les écritures équilibrées d'une opération. */
export function buildEntries(tx: TxInput, accounts: Map<string, AccountInfo>): Entry[] {
  const t = OP_BY_CODE[tx.op_type];
  if (!t) throw new EngineError(`Type d'opération inconnu : ${tx.op_type}`);
  const A = tx.amount;
  if (A <= 0n) throw new EngineError('Le montant doit être strictement positif');
  const cur = tx.currency;
  let effect = t.effect;

  // Cas contextuels
  if (tx.op_type === 'approvisionnement' && tx.source_id) effect = 'transfer';
  if (tx.op_type === 'remboursement_recu' && tx.loan_id) effect = 'loan_recovery';

  switch (effect) {
    case 'receipt': {
      const d = acc(accounts, tx.dest_kind, tx.dest_id, 'Caisse ou compte destinataire');
      sameCurrency(d, cur, 'Le compte destinataire');
      return [e('external', null, cur, -A), e(d.kind, d.id, cur, A)];
    }
    case 'loan_recovery': {
      if (!tx.loan_id) throw new EngineError('Le prêt concerné est obligatoire');
      const d = acc(accounts, tx.dest_kind, tx.dest_id, 'Caisse ou compte destinataire');
      sameCurrency(d, cur, 'Le compte destinataire');
      return [e('receivable', tx.loan_id, cur, -A), e(d.kind, d.id, cur, A)];
    }
    case 'withdrawal': {
      const d = acc(accounts, tx.dest_kind ?? 'cash', tx.dest_id, 'Caisse destinataire');
      sameCurrency(d, cur, 'La caisse destinataire');
      if (tx.source_id) {
        const s = acc(accounts, 'bank', tx.source_id, 'Compte bancaire source');
        sameCurrency(s, cur, 'Le compte bancaire');
        if (s.is_tracked !== false) return [e('bank', s.id, cur, -A), e(d.kind, d.id, cur, A)];
      }
      // Retrait d'un compte non suivi : fonds venant de l'extérieur du périmètre
      return [e('external', null, cur, -A), e(d.kind, d.id, cur, A)];
    }
    case 'expense': {
      const s = acc(accounts, tx.source_kind, tx.source_id, 'Caisse ou compte source');
      sameCurrency(s, cur, 'Le compte source');
      return [e(s.kind, s.id, cur, -A), e('expense', tx.category_id ?? null, cur, A)];
    }
    case 'deposit': {
      const s = acc(accounts, tx.source_kind ?? 'cash', tx.source_id, 'Caisse source');
      sameCurrency(s, cur, 'La caisse source');
      if (tx.dest_id) {
        const d = acc(accounts, 'bank', tx.dest_id, 'Compte bancaire destinataire');
        sameCurrency(d, cur, 'Le compte bancaire destinataire');
        if (d.is_tracked !== false) return [e(s.kind, s.id, cur, -A), e('bank', d.id, cur, A)];
        return [e(s.kind, s.id, cur, -A), e('third_party_bank', d.id, cur, A)];
      }
      if (!tx.third_party_bank) throw new EngineError('Indiquez le compte bancaire destinataire ou la banque du tiers');
      return [e(s.kind, s.id, cur, -A), e('third_party_bank', null, cur, A)];
    }
    case 'loan_out': {
      if (!tx.loan_id) throw new EngineError('Le prêt doit être rattaché à une fiche de créance');
      const s = acc(accounts, tx.source_kind, tx.source_id, 'Caisse ou compte source');
      sameCurrency(s, cur, 'Le compte source');
      return [e(s.kind, s.id, cur, -A), e('receivable', tx.loan_id, cur, A)];
    }
    case 'transfer': {
      const s = acc(accounts, tx.source_kind, tx.source_id, 'Caisse ou compte source');
      const d = acc(accounts, tx.dest_kind, tx.dest_id, 'Caisse ou compte destinataire');
      if (s.id === d.id) throw new EngineError('La source et la destination doivent être différentes');
      sameCurrency(s, cur, 'Le compte source');
      if (d.currency === cur) return [e(s.kind, s.id, cur, -A), e(d.kind, d.id, cur, A)];
      let D = tx.dest_amount ?? null;
      if ((D === null || D === 0n) && tx.exchange_rate) D = convert(A, tx.exchange_rate);
      if (!D || D <= 0n) throw new EngineError(`Conversion ${cur} → ${d.currency} : indiquez le taux de change ou le montant reçu`);
      return [
        e(s.kind, s.id, cur, -A),
        e('fx', null, cur, A),
        e('fx', null, d.currency, -D),
        e(d.kind, d.id, d.currency, D),
      ];
    }
    case 'shortage': {
      const s = acc(accounts, 'cash', tx.source_id ?? tx.dest_id, 'Caisse concernée');
      sameCurrency(s, cur, 'La caisse');
      return [e('cash', s.id, cur, -A), e('gap', s.id, cur, A)];
    }
    case 'overage': {
      const s = acc(accounts, 'cash', tx.dest_id ?? tx.source_id, 'Caisse concernée');
      sameCurrency(s, cur, 'La caisse');
      return [e('gap', s.id, cur, -A), e('cash', s.id, cur, A)];
    }
    case 'adjustment': {
      const id = tx.source_id ?? tx.dest_id;
      const kind = tx.source_id ? tx.source_kind : tx.dest_kind;
      const s = acc(accounts, kind ?? 'cash', id, 'Caisse ou compte concerné');
      sameCurrency(s, cur, 'Le compte');
      const sign = tx.adjustment_sign === -1 ? -1n : 1n;
      if (tx.adjustment_sign !== 1 && tx.adjustment_sign !== -1) throw new EngineError('Précisez le sens de la régularisation (+ ou −)');
      return [e(s.kind, s.id, cur, sign * A), e('gap', s.id, cur, -sign * A)];
    }
    case 'action':
      throw new EngineError("L'annulation et la correction s'appliquent à une opération existante (journal des transactions)");
  }
}

/** Vérifie l'équilibre des écritures par devise. */
export function assertBalanced(entries: Entry[]) {
  const by = new Map<string, Cents>();
  for (const x of entries) by.set(x.currency, (by.get(x.currency) ?? 0n) + x.amount);
  for (const [c, s] of by) if (s !== 0n) throw new EngineError(`Écritures déséquilibrées en ${c}`);
}

// ---------------------------------------------------------------------------
// Agrégation des flux de trésorerie
// ---------------------------------------------------------------------------

export type Bucket =
  | 'entrees_externes' | 'recouvrements' | 'retraits_bancaires' | 'transferts_entrants'
  | 'depots_bancaires' | 'depenses_effectives' | 'prets_accordes' | 'transferts_sortants'
  | 'manquants' | 'excedents' | 'regularisations' | 'interne';

export const BUCKET_LABELS: Record<Bucket, string> = {
  entrees_externes: 'Entrées externes',
  recouvrements: 'Recouvrements de créances',
  retraits_bancaires: 'Retraits bancaires',
  transferts_entrants: 'Transferts entrants',
  depots_bancaires: 'Dépôts bancaires',
  depenses_effectives: 'Dépenses effectives',
  prets_accordes: 'Prêts accordés',
  transferts_sortants: 'Transferts sortants',
  manquants: 'Manquants de caisse',
  excedents: 'Excédents de caisse',
  regularisations: 'Régularisations',
  interne: 'Mouvements internes au périmètre',
};

export interface EngineTx {
  id: string;
  number: string;
  op_date: string; // ISO
  op_type: string;
  label: string;
  beneficiary_name?: string | null;
  category_id?: string | null;
  project?: string | null;
  justification_status?: string;
  third_party_bank?: string | null;
  entries: Entry[];
}

export interface Movement {
  tx: EngineTx;
  delta: Cents; // effet net sur le périmètre de caisse
  bucket: Bucket;
  counterpartRef: string | null;
}

/** Classe l'effet d'une opération sur un périmètre de caisses donné. */
export function classify(tx: EngineTx, scope: Set<string>, currency: string): Movement | null {
  const inScope = tx.entries.filter((x) => x.account_kind === 'cash' && x.account_ref && scope.has(x.account_ref) && x.currency === currency);
  if (inScope.length === 0) return null;
  const delta = inScope.reduce((a, x) => a + x.amount, 0n);
  if (delta === 0n) return { tx, delta, bucket: 'interne', counterpartRef: null };
  const others = tx.entries.filter((x) => !inScope.includes(x));
  // contrepartie : écriture de sens opposé hors périmètre (première trouvée)
  const cp = others.find((x) => (delta < 0n ? x.amount > 0n : x.amount < 0n)) ?? others[0];
  let bucket: Bucket;
  switch (cp?.account_kind) {
    case 'external': bucket = delta > 0n ? 'entrees_externes' : 'depenses_effectives'; break;
    case 'expense': bucket = 'depenses_effectives'; break;
    case 'receivable': bucket = delta < 0n ? 'prets_accordes' : 'recouvrements'; break;
    case 'bank': bucket = delta < 0n ? 'depots_bancaires' : 'retraits_bancaires'; break;
    case 'third_party_bank': bucket = 'depots_bancaires'; break;
    case 'gap':
      bucket = tx.op_type === 'manquant' ? 'manquants' : tx.op_type === 'excedent' ? 'excedents' : 'regularisations';
      break;
    default: bucket = delta < 0n ? 'transferts_sortants' : 'transferts_entrants';
  }
  return { tx, delta, bucket, counterpartRef: cp?.account_ref ?? null };
}

export interface CashFlowSummary {
  currency: string;
  opening: Cents;
  entrees_externes: Cents;
  recouvrements: Cents;
  retraits_bancaires: Cents;
  transferts_entrants: Cents;
  total_entrees: Cents;
  fonds_a_gerer: Cents;
  depots_bancaires: Cents;
  depenses_effectives: Cents;
  prets_accordes: Cents;
  autres_decaissements: Cents;
  transferts_sortants: Cents;
  total_sorties: Cents;
  manquants: Cents;
  excedents: Cents;
  regularisations: Cents; // net signé
  closing: Cents;
  check_ok: boolean; // égalité ressources = emplois vérifiée
  tx_count: number;
  movements: Movement[];
}

/**
 * Résumé des flux d'un périmètre de caisses sur une période.
 * `opening` = solde théorique du périmètre au début de la période (issu des écritures).
 */
export function summarize(opening: Cents, txs: EngineTx[], scope: Set<string>, currency: string): CashFlowSummary {
  const b: Record<Bucket, Cents> = {
    entrees_externes: 0n, recouvrements: 0n, retraits_bancaires: 0n, transferts_entrants: 0n,
    depots_bancaires: 0n, depenses_effectives: 0n, prets_accordes: 0n, transferts_sortants: 0n,
    manquants: 0n, excedents: 0n, regularisations: 0n, interne: 0n,
  };
  const movements: Movement[] = [];
  let net = 0n;
  const sorted = [...txs].sort((a, b2) => a.op_date.localeCompare(b2.op_date) || a.number.localeCompare(b2.number));
  for (const tx of sorted) {
    const m = classify(tx, scope, currency);
    if (!m) continue;
    movements.push(m);
    net += m.delta;
    if (m.bucket === 'regularisations') b.regularisations += m.delta;
    else b[m.bucket] += m.delta < 0n ? -m.delta : m.delta;
  }
  const total_entrees = b.entrees_externes + b.recouvrements + b.retraits_bancaires + b.transferts_entrants;
  const autres = b.depenses_effectives + b.prets_accordes;
  const total_sorties = b.depots_bancaires + autres + b.transferts_sortants;
  const closing = opening + net;
  const computed = opening + total_entrees + b.excedents + b.regularisations - total_sorties - b.manquants;
  return {
    currency,
    opening,
    entrees_externes: b.entrees_externes,
    recouvrements: b.recouvrements,
    retraits_bancaires: b.retraits_bancaires,
    transferts_entrants: b.transferts_entrants,
    total_entrees,
    fonds_a_gerer: opening + total_entrees,
    depots_bancaires: b.depots_bancaires,
    depenses_effectives: b.depenses_effectives,
    prets_accordes: b.prets_accordes,
    autres_decaissements: autres,
    transferts_sortants: b.transferts_sortants,
    total_sorties,
    manquants: b.manquants,
    excedents: b.excedents,
    regularisations: b.regularisations,
    closing,
    check_ok: computed === closing,
    tx_count: movements.length,
    movements,
  };
}

/** Solde d'un compte à partir de son solde initial et des écritures. */
export function accountBalance(openingBalance: Cents, entries: Entry[], kind: AccountKind, id: string): Cents {
  return entries.reduce((a, x) => (x.account_kind === kind && x.account_ref === id ? a + x.amount : a), openingBalance);
}

// ---------------------------------------------------------------------------
// Créances
// ---------------------------------------------------------------------------

export type LoanStatus = 'en_cours' | 'partiel' | 'rembourse' | 'en_retard' | 'litige';
export const LOAN_STATUS_LABELS: Record<LoanStatus, string> = {
  en_cours: 'En cours',
  partiel: 'Partiellement remboursé',
  rembourse: 'Remboursé',
  en_retard: 'En retard',
  litige: 'En litige',
};

export function loanStatus(principal: Cents, repaid: Cents, regularized: Cents, dueDate: string | null, inDispute: boolean, today: string): { status: LoanStatus; remaining: Cents } {
  const remaining = principal - repaid - regularized;
  if (remaining <= 0n) return { status: 'rembourse', remaining: 0n };
  if (inDispute) return { status: 'litige', remaining };
  if (dueDate && dueDate < today) return { status: 'en_retard', remaining };
  if (repaid > 0n) return { status: 'partiel', remaining };
  return { status: 'en_cours', remaining };
}

/** Billetage : nombre de coupures -> total en centimes. */
export function countDenominations(counts: { value: string | number; count: number }[]): Cents {
  return counts.reduce((a, d) => {
    const n = Math.max(0, Math.floor(Number(d.count) || 0));
    return a + toCents(d.value) * BigInt(n);
  }, 0n);
}

export const DEFAULT_DENOMINATIONS: Record<string, number[]> = {
  USD: [100, 50, 20, 10, 5, 2, 1],
  CDF: [20000, 10000, 5000, 1000, 500, 200, 100, 50],
  EUR: [500, 200, 100, 50, 20, 10, 5, 2, 1],
};
