/** Tests unitaires du moteur de calcul (fonctions pures). */
import { describe, it, expect } from 'vitest';
import { toCents, fromCents, formatMoney, convert } from '@/lib/money';
import { buildEntries, assertBalanced, summarize, AccountInfo, EngineTx, loanStatus, countDenominations } from '@/lib/engine';

const accounts = new Map<string, AccountInfo>([
  ['C1', { id: 'C1', kind: 'cash', currency: 'USD' }],
  ['C2', { id: 'C2', kind: 'cash', currency: 'USD' }],
  ['CDF', { id: 'CDF', kind: 'cash', currency: 'CDF' }],
  ['B1', { id: 'B1', kind: 'bank', currency: 'USD', is_tracked: true }],
  ['T1', { id: 'T1', kind: 'bank', currency: 'USD', is_tracked: false }],
]);
let n = 0;
const tx = (op_type: string, amount: string, extra: any = {}, date = '2026-12-15T10:00:00'): EngineTx => ({
  id: String(++n), number: `T${String(n).padStart(4, '0')}`, op_date: date, op_type, label: op_type,
  entries: buildEntries({ op_type, amount: toCents(amount), currency: extra.currency ?? 'USD', ...extra }, accounts),
});

describe('Arithmétique à précision fixe', () => {
  it('ne perd aucun centime', () => {
    let s = 0n;
    for (let i = 0; i < 10; i++) s += toCents('0.10');
    expect(fromCents(s)).toBe('1.00');
    expect(toCents('1 234,56')).toBe(123456n);
    expect(toCents('356000')).toBe(35600000n);
    expect(() => toCents('12.345')).toThrow();
    expect(formatMoney(toCents('-6200'), 'USD')).toBe('-6 200,00 USD');
  });
  it('convertit avec un taux décimal et arrondi bancaire', () => {
    expect(fromCents(convert(toCents('100'), '2850.5'))).toBe('285050.00');
    expect(fromCents(convert(toCents('0.05'), '0.5'))).toBe('0.02'); // 2,5 c -> 2 c (pair)
  });
});

describe('Écritures en partie double', () => {
  it('chaque type génère des écritures équilibrées', () => {
    for (const [t, x] of [
      ['reception_fonds', { dest_kind: 'cash', dest_id: 'C1' }],
      ['depense_personnelle', { source_kind: 'cash', source_id: 'C1' }],
      ['depot_bancaire', { source_kind: 'cash', source_id: 'C1', dest_id: 'B1' }],
      ['depot_bancaire', { source_kind: 'cash', source_id: 'C1', dest_id: 'T1' }],
      ['pret_accorde', { source_kind: 'cash', source_id: 'C1', loan_id: 'L1' }],
      ['recouvrement_pret', { dest_kind: 'cash', dest_id: 'C1', loan_id: 'L1' }],
      ['transfert_interne', { source_kind: 'cash', source_id: 'C1', dest_kind: 'cash', dest_id: 'C2' }],
      ['manquant', { source_id: 'C1' }],
      ['excedent', { dest_id: 'C1' }],
      ['regularisation', { source_kind: 'cash', source_id: 'C1', adjustment_sign: -1 }],
    ] as const) {
      expect(() => assertBalanced(buildEntries({ op_type: t, amount: 1000n, currency: 'USD', ...(x as any) }, accounts))).not.toThrow();
    }
  });
  it('refuse de mélanger des devises sans conversion', () => {
    expect(() => buildEntries({ op_type: 'depense_personnelle', amount: 100n, currency: 'CDF', source_kind: 'cash', source_id: 'C1' }, accounts)).toThrow(/USD/);
  });
});

describe('Règles de gestion', () => {
  it('un transfert interne n’est pas une dépense et n’est pas compté deux fois', () => {
    const t = tx('transfert_interne', '1000', { source_kind: 'cash', source_id: 'C1', dest_kind: 'cash', dest_id: 'C2' });
    const both = summarize(toCents('5000'), [t], new Set(['C1', 'C2']), 'USD');
    expect(both.depenses_effectives).toBe(0n);
    expect(both.total_sorties).toBe(0n);
    expect(both.closing).toBe(toCents('5000'));
    const one = summarize(toCents('5000'), [t], new Set(['C1']), 'USD');
    expect(one.transferts_sortants).toBe(toCents('1000'));
    expect(one.depenses_effectives).toBe(0n);
    expect(one.closing).toBe(toCents('4000'));
  });
  it('un dépôt diminue la caisse et augmente le compte bancaire', () => {
    const t = tx('depot_bancaire', '2500', { source_kind: 'cash', source_id: 'C1', dest_id: 'B1' });
    expect(t.entries.find((e) => e.account_ref === 'C1')!.amount).toBe(-250000n);
    expect(t.entries.find((e) => e.account_ref === 'B1')!.amount).toBe(250000n);
    const s = summarize(toCents('3000'), [t], new Set(['C1']), 'USD');
    expect(s.depots_bancaires).toBe(250000n);
    expect(s.depenses_effectives).toBe(0n);
  });
  it('un prêt crée une créance ; le remboursement du principal n’est pas un revenu', () => {
    const p = tx('pret_accorde', '5000', { source_kind: 'cash', source_id: 'C1', loan_id: 'L1' });
    const r1 = tx('recouvrement_pret', '2000', { dest_kind: 'cash', dest_id: 'C1', loan_id: 'L1' }, '2026-12-16T10:00:00');
    const s = summarize(toCents('10000'), [p, r1], new Set(['C1']), 'USD');
    expect(s.prets_accordes).toBe(toCents('5000'));
    expect(s.recouvrements).toBe(toCents('2000'));
    expect(s.entrees_externes).toBe(0n);
    expect(s.closing).toBe(toCents('7000'));
    expect(s.check_ok).toBe(true);
  });
  it('remboursements partiels et statuts de créance', () => {
    expect(loanStatus(toCents('5000'), 0n, 0n, '2027-01-15', false, '2026-12-16')).toEqual({ status: 'en_cours', remaining: toCents('5000') });
    expect(loanStatus(toCents('5000'), toCents('2000'), 0n, '2027-01-15', false, '2026-12-16')).toEqual({ status: 'partiel', remaining: toCents('3000') });
    expect(loanStatus(toCents('5000'), toCents('2000'), 0n, '2026-12-01', false, '2026-12-16').status).toBe('en_retard');
    expect(loanStatus(toCents('5000'), toCents('4000'), toCents('1000'), '2026-12-01', false, '2026-12-16')).toEqual({ status: 'rembourse', remaining: 0n });
    expect(loanStatus(toCents('5000'), 0n, 0n, null, true, '2026-12-16').status).toBe('litige');
  });
  it('un manquant est présenté séparément des dépenses', () => {
    const m = tx('manquant', '6200', { source_id: 'C1' });
    const s = summarize(toCents('10000'), [m], new Set(['C1']), 'USD');
    expect(s.manquants).toBe(toCents('6200'));
    expect(s.depenses_effectives).toBe(0n);
    expect(s.autres_decaissements).toBe(0n);
  });
  it('change de devise : montant d’origine conservé, aucune addition de devises', () => {
    const t = tx('transfert_interne', '100', { source_kind: 'cash', source_id: 'C1', dest_kind: 'cash', dest_id: 'CDF', exchange_rate: '2850' });
    expect(t.entries.filter((e) => e.currency === 'USD').reduce((a, e) => a + e.amount, 0n)).toBe(0n);
    expect(t.entries.filter((e) => e.currency === 'CDF').reduce((a, e) => a + e.amount, 0n)).toBe(0n);
    expect(t.entries.find((e) => e.account_ref === 'CDF')!.amount).toBe(toCents('285000'));
    const usd = summarize(toCents('1000'), [t], new Set(['C1']), 'USD');
    const cdf = summarize(0n, [t], new Set(['CDF']), 'CDF');
    expect(usd.closing).toBe(toCents('900'));
    expect(usd.transferts_sortants).toBe(toCents('100'));
    expect(cdf.closing).toBe(toCents('285000'));
    expect(cdf.transferts_entrants).toBe(toCents('285000'));
  });
  it('billetage', () => {
    expect(countDenominations([{ value: 100, count: 80 }, { value: 50, count: 14 }, { value: 20, count: 5 }])).toBe(toCents('8800'));
  });
});
