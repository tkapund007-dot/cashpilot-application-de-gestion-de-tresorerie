/** Tests d'intégration des règles (base PostgreSQL réelle en mémoire). */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
process.env.CASHPILOT_DB = 'memory';
process.env.CASHPILOT_DATA_DIR = require('path').join(require('os').tmpdir(), 'cashpilot-test2-' + process.pid);
import { getDb, resetDb, Db } from '@/lib/db';
import { setupFirstAdmin } from '@/lib/services/auth';
import { getFullSummary, loansOverview } from '@/lib/services/analytics';
import { createTransaction, updateTransaction, cancelTransaction, validateTransaction, balancesBefore } from '@/lib/services/transactions';
import { closeDay, reopenClosure } from '@/lib/services/closures';
import { repayLoan, regularizeLoan } from '@/lib/services/loans';
import { uuid } from '@/lib/security';
import { formatMoney, toCents } from '@/lib/money';
import { Ctx } from '@/lib/services/core';

let db: Db;
let ctx: Ctx;
let cash: string, cdf: string, bank: string;
const usd = (c: bigint) => formatMoney(c, 'USD');
const T = <R>(fn: (q: any) => Promise<R>) => db.tx(fn);

beforeAll(async () => {
  db = await getDb();
  const r = await T((q) => setupFirstAdmin(q, { email: 'a@test.cd', full_name: 'Admin', password: 'MotDePasse2026', with_demo: false }));
  ctx = { userId: r.userId, userName: 'Admin', workspaceId: r.workspaceId, role: 'admin', perms: ['read', 'write', 'validate', 'close', 'reopen', 'admin', 'export'] };
  cash = uuid(); cdf = uuid(); bank = uuid();
  await db.query(`INSERT INTO cash_accounts (id, workspace_id, name, currency, opening_balance, opening_date) VALUES ($1,$2,'Caisse test','USD',10000,'2026-12-01'), ($3,$2,'Caisse CDF test','CDF',0,'2026-12-01')`, [cash, ctx.workspaceId, cdf]);
  await db.query(`INSERT INTO bank_accounts (id, workspace_id, bank_name, account_label, currency, opening_balance, opening_date, is_tracked) VALUES ($1,$2,'Rawbank','Courant','USD',0,'2026-12-01',true)`, [bank, ctx.workspaceId]);
});
afterAll(async () => { await resetDb(); });

const bal = async (id: string, before = '2027-01-01') => (await balancesBefore(db, ctx.workspaceId, 'cash', [id], before)).get(id)!;

describe('Correction rétroactive', () => {
  it('recalcule tous les soldes postérieurs et trace la modification', async () => {
    const a = await T((q) => createTransaction(q, ctx, { op_date: '2026-12-02T10:00', op_type: 'depense_personnelle', amount: '1000', currency: 'USD', source_kind: 'cash', source_id: cash, label: 'Achat' }));
    await T((q) => createTransaction(q, ctx, { op_date: '2026-12-03T10:00', op_type: 'reception_fonds', amount: '500', currency: 'USD', dest_kind: 'cash', dest_id: cash, label: 'Entrée' }));
    expect(usd(await bal(cash, '2026-12-04'))).toBe('9 500,00 USD');
    await T((q) => updateTransaction(q, ctx, a.id, { op_date: '2026-12-02T10:00', op_type: 'depense_personnelle', amount: '1200', currency: 'USD', source_kind: 'cash', source_id: cash, label: 'Achat' }, 'Erreur de saisie du montant'));
    expect(usd(await bal(cash, '2026-12-03'))).toBe('8 800,00 USD');
    expect(usd(await bal(cash, '2026-12-04'))).toBe('9 300,00 USD');
    const log = await db.query<any>(`SELECT * FROM audit_logs WHERE entity_id=$1 AND action='modification'`, [a.id]);
    expect(log.rows[0].old_value.amount).toBe('1000.00');
    expect(log.rows[0].new_value.amount).toBe('1200.00');
    expect(log.rows[0].reason).toBe('Erreur de saisie du montant');
  });
  it('exige un motif', async () => {
    const a = await T((q) => createTransaction(q, ctx, { op_date: '2026-12-02T11:00', op_type: 'don', amount: '10', currency: 'USD', source_kind: 'cash', source_id: cash }));
    await expect(T((q) => updateTransaction(q, ctx, a.id, { op_date: '2026-12-02T11:00', op_type: 'don', amount: '20', currency: 'USD', source_kind: 'cash', source_id: cash }, ''))).rejects.toThrow(/motif/);
  });
});

describe('Opérations en attente, annulation et suppression', () => {
  it('une opération en attente ne modifie pas le solde validé', async () => {
    const before = await bal(cash);
    const p = await T((q) => createTransaction(q, ctx, { op_date: '2026-12-05T10:00', op_type: 'don', amount: '300', currency: 'USD', source_kind: 'cash', source_id: cash, status: 'en_attente' }));
    expect(await bal(cash)).toBe(before);
    await T((q) => validateTransaction(q, ctx, p.id));
    expect(await bal(cash)).toBe(before - toCents('300'));
    await T((q) => cancelTransaction(q, ctx, p.id, 'Don annulé par le bénéficiaire'));
    expect(await bal(cash)).toBe(before);
  });
  it('interdit la suppression physique d’une opération validée', async () => {
    const p = await T((q) => createTransaction(q, ctx, { op_date: '2026-12-05T11:00', op_type: 'don', amount: '1', currency: 'USD', source_kind: 'cash', source_id: cash }));
    await expect(db.tx((q) => q.query('DELETE FROM transactions WHERE id=$1', [p.id]))).rejects.toThrow(/Suppression interdite/);
  });
  it('détecte les doublons avant validation', async () => {
    const pl = { op_date: '2026-12-06T10:00', op_type: 'frais_medicaux', amount: '75', currency: 'USD', source_kind: 'cash' as const, source_id: cash, beneficiary_name: 'Clinique' };
    await T((q) => createTransaction(q, ctx, pl));
    await expect(T((q) => createTransaction(q, ctx, pl))).rejects.toMatchObject({ code: 'DUPLICATE' });
  });
});

describe('Prêts et remboursements partiels', () => {
  it('met à jour le solde de la créance', async () => {
    const p = await T((q) => createTransaction(q, ctx, { op_date: '2026-12-07T10:00', op_type: 'pret_accorde', amount: '2000', currency: 'USD', source_kind: 'cash', source_id: cash, beneficiary_name: 'Monsieur Papy', loan_due_date: '2026-12-31' }));
    const loan = (await db.query<any>('SELECT loan_id FROM transactions WHERE id=$1', [p.id])).rows[0].loan_id;
    await T((q) => repayLoan(q, ctx, loan, { date: '2026-12-08', amount: '500', dest_kind: 'cash', dest_id: cash }));
    await T((q) => repayLoan(q, ctx, loan, { date: '2026-12-09', amount: '700', dest_kind: 'cash', dest_id: cash }));
    let l = (await loansOverview(db, ctx.workspaceId, '2026-12-10')).find((x) => x.id === loan)!;
    expect(usd(l.repaid)).toBe('1 200,00 USD');
    expect(usd(l.remaining)).toBe('800,00 USD');
    expect(l.status).toBe('partiel');
    await expect(T((q) => repayLoan(q, ctx, loan, { date: '2026-12-10', amount: '900', dest_kind: 'cash', dest_id: cash }))).rejects.toThrow(/dépasse/);
    await T((q) => regularizeLoan(q, ctx, loan, { amount: '100', reason: 'Remise accordée par la hiérarchie', date: '2026-12-10' }));
    l = (await loansOverview(db, ctx.workspaceId, '2026-12-10')).find((x) => x.id === loan)!;
    expect(usd(l.remaining)).toBe('700,00 USD');
    const s = (await getFullSummary(db, ctx.workspaceId, { from: '2026-12-07', to: '2026-12-10', currency: 'USD' })).summary;
    expect(usd(s.recouvrements)).toBe('1 200,00 USD');
    expect(usd(s.entrees_externes)).toBe('0,00 USD');
    expect(s.check_ok).toBe(true);
  });
});

describe('Transferts internes et changement de devise', () => {
  it('transfert USD -> CDF avec taux conservé', async () => {
    const t = await T((q) => createTransaction(q, ctx, { op_date: '2026-12-11T10:00', op_type: 'transfert_interne', amount: '100', currency: 'USD', source_kind: 'cash', source_id: cash, dest_kind: 'cash', dest_id: cdf, exchange_rate: '2850' }));
    const row = (await db.query<any>('SELECT * FROM transactions WHERE id=$1', [t.id])).rows[0];
    expect(row.amount).toBe('100.00');
    expect(row.dest_amount).toBe('285000.00');
    expect(row.exchange_rate).toBe('2850.00000000');
    expect(formatMoney(await bal(cdf), 'CDF')).toBe('285 000,00 CDF');
    const s = (await getFullSummary(db, ctx.workspaceId, { from: '2026-12-11', to: '2026-12-11', currency: 'USD' })).summary;
    expect(usd(s.depenses_effectives)).toBe('0,00 USD');
  });
  it('dépôt vers compte suivi', async () => {
    await T((q) => createTransaction(q, ctx, { op_date: '2026-12-11T11:00', op_type: 'depot_bancaire', amount: '1000', currency: 'USD', source_kind: 'cash', source_id: cash, dest_kind: 'bank', dest_id: bank }));
    const b = (await balancesBefore(db, ctx.workspaceId, 'bank', [bank], '2027-01-01')).get(bank)!;
    expect(usd(b)).toBe('1 000,00 USD');
  });
});

describe('Clôture de caisse', () => {
  it('écart : jamais régularisé sans validation, puis report du solde et verrouillage', async () => {
    await T((q) => createTransaction(q, ctx, { op_date: '2026-12-12T10:00', op_type: 'courses_maison', amount: '50', currency: 'USD', source_kind: 'cash', source_id: cash }));
    const theo = await bal(cash, '2026-12-13');
    const physical = theo - toCents('20');
    await expect(T((q) => closeDay(q, ctx, { cash_account_id: cash, date: '2026-12-12', physical: (Number(physical) / 100).toFixed(2) }))).rejects.toMatchObject({ code: 'GAP_TREATMENT_REQUIRED' });
    await expect(T((q) => closeDay(q, ctx, { cash_account_id: cash, date: '2026-12-12', physical: (Number(physical) / 100).toFixed(2), gap_treatment: 'manquant', gap_explanation: 'Billet manquant' }))).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    const r = await T((q) => closeDay(q, ctx, { cash_account_id: cash, date: '2026-12-12', physical: (Number(physical) / 100).toFixed(2), gap_treatment: 'manquant', gap_explanation: 'Billet manquant', confirm_adjustment: true }));
    expect(r.status).toBe('validee');
    expect(await bal(cash, '2026-12-13')).toBe(physical); // ouverture du lendemain = clôture validée
    // Le manquant enregistré n'est pas déduit une seconde fois
    const s = (await getFullSummary(db, ctx.workspaceId, { from: '2026-12-12', to: '2026-12-12', currency: 'USD', cash_ids: [cash] })).summary;
    expect(usd(s.manquants)).toBe('20,00 USD');
    expect(s.closing).toBe(physical);
    // Période clôturée
    await expect(T((q) => createTransaction(q, ctx, { op_date: '2026-12-12T15:00', op_type: 'don', amount: '5', currency: 'USD', source_kind: 'cash', source_id: cash }))).rejects.toMatchObject({ code: 'PERIOD_CLOSED' });
    const cl = (await db.query<any>(`SELECT id FROM cash_closures WHERE cash_account_id=$1 AND status='validee'`, [cash])).rows[0];
    await T((q) => reopenClosure(q, ctx, cl.id, 'Correction autorisée par le DGA'));
    await T((q) => createTransaction(q, ctx, { op_date: '2026-12-12T15:00', op_type: 'don', amount: '5', currency: 'USD', source_kind: 'cash', source_id: cash }));
  });
});
