/**
 * Espace de démonstration — scénario de test financier obligatoire (15 et 16 décembre 2026).
 * Isolé des données réelles (espace de travail distinct, marqué « démonstration »).
 */
import { Queryable } from '../db';
import { uuid } from '../security';
import { Ctx, createWorkspace } from './core';
import { createTransaction, TxPayload } from './transactions';
import { closeDay } from './closures';

export const DEMO_NAME = 'Démonstration — Scénario de test';

export async function seedDemoWorkspace(q: Queryable, ownerId: string, ownerName: string) {
  const ws = await createWorkspace(q, DEMO_NAME, true, ownerId, { withDefaultAccounts: false });
  const ctx: Ctx = { userId: ownerId, userName: ownerName, workspaceId: ws, role: 'admin', perms: ['read', 'write', 'validate', 'close', 'reopen', 'admin', 'export'] };
  const ids = await seedScenario(q, ctx);
  return { workspaceId: ws, ...ids };
}

export async function seedScenario(q: Queryable, ctx: Ctx) {
  const ws = ctx.workspaceId;
  const cash = uuid();
  await q.query(`INSERT INTO cash_accounts (id, workspace_id, name, currency, opening_balance, opening_date) VALUES ($1,$2,'Caisse principale USD','USD',356000,'2026-12-15')`, [cash, ws]);
  await q.query(`INSERT INTO cash_accounts (id, workspace_id, name, currency, opening_balance, opening_date) VALUES ($1,$2,'Caisse CDF','CDF',0,'2026-12-15')`, [uuid(), ws]);
  const banks: Record<string, string> = {};
  for (const b of ['TMB', 'BGFI Bank', 'Equity BCDC', 'UBA', 'Rawbank', 'Ecobank']) {
    const id = uuid();
    banks[b] = id;
    await q.query(
      `INSERT INTO bank_accounts (id, workspace_id, bank_name, account_label, account_number_masked, currency, opening_balance, opening_date, is_tracked) VALUES ($1,$2,$3,$4,'•••• 0000','USD',0,'2026-12-15',true)`,
      [id, ws, b, `Compte courant USD`],
    );
  }
  const cat = async (name: string) => (await q.query<any>('SELECT id FROM categories WHERE workspace_id=$1 AND name=$2', [ws, name])).rows[0]?.id ?? null;
  const univ = await cat('Université');
  const assist = await cat('Assistance sociale');
  const med = await cat('Assistance médicale');

  const out = (op_type: string, amount: number, label: string, extra: Partial<TxPayload> = {}): TxPayload => ({
    op_date: '2026-12-15T10:00', op_type, amount: String(amount), currency: 'USD', label, source_kind: 'cash', source_id: cash, payment_method: 'Espèces', ...extra,
  });
  const day15: TxPayload[] = [
    out('depot_bancaire', 100000, 'Dépôt TMB', { dest_kind: 'bank', dest_id: banks['TMB'], payment_method: 'Bordereau de versement' }),
    out('depot_bancaire', 50000, 'Dépôt BGFI', { dest_kind: 'bank', dest_id: banks['BGFI Bank'], payment_method: 'Bordereau de versement' }),
    out('depot_bancaire', 50000, 'Dépôt Equity', { dest_kind: 'bank', dest_id: banks['Equity BCDC'], payment_method: 'Bordereau de versement' }),
    out('depot_bancaire', 120000, 'Dépôt UBA', { dest_kind: 'bank', dest_id: banks['UBA'], payment_method: 'Bordereau de versement' }),
    out('manquant', 6200, 'Manquant validé à justifier', { observations: 'Manquant constaté et validé, en attente de justification' }),
    out('frais_scolaires', 520, 'Université', { subcategory_id: univ, beneficiary_name: 'Université' }),
    out('frais_protocolaires', 300, 'Service protocolaire', { beneficiary_name: 'Service protocolaire' }),
    out('depense_personnelle', 300, 'Assistance', { category_id: assist, beneficiary_name: 'Assistance' }),
    out('transfert_tiers', 1200, 'Transfert à un tiers', { beneficiary_name: 'Tiers bénéficiaire' }),
    out('pret_accorde', 5000, 'Prêt accordé', { beneficiary_name: 'Débiteur (démo)', loan_due_date: '2027-01-15' }),
    out('remboursement_effectue', 2800, 'Remboursement effectué', { beneficiary_name: 'Créancier (démo)' }),
    out('don', 500, 'Don bénéficiaire 1', { beneficiary_name: 'Bénéficiaire 1' }),
    out('don', 500, 'Don bénéficiaire 2', { beneficiary_name: 'Bénéficiaire 2' }),
    out('don', 200, 'Don au nettoyeur', { beneficiary_name: 'Nettoyeur' }),
    out('ration', 500, 'Complément de ration', { beneficiary_name: 'Ménage' }),
    out('contribution', 9000, 'Contribution', { beneficiary_name: 'Contribution' }),
    out('courses_maison', 180, 'Courses pour la maison', { beneficiary_name: 'Supermarché' }),
  ];
  for (const [i, t] of day15.entries()) {
    t.op_date = `2026-12-15T${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
    await createTransaction(q, ctx, t, { force: true });
  }
  await closeDay(q, ctx, {
    cash_account_id: cash, date: '2026-12-15',
    denominations: [{ value: 100, count: 80 }, { value: 50, count: 14 }, { value: 20, count: 5 }],
    observations: 'Clôture du scénario de test : solde physique conforme (8 800 USD).',
  });
  const day16: TxPayload[] = [
    { op_date: '2026-12-16T09:00', op_type: 'reception_fonds', amount: '8000', currency: 'USD', label: 'Première entrée', dest_kind: 'cash', dest_id: cash, beneficiary_name: 'Provenance des fonds', payment_method: 'Espèces' },
    { op_date: '2026-12-16T09:30', op_type: 'reception_fonds', amount: '10000', currency: 'USD', label: 'Deuxième entrée', dest_kind: 'cash', dest_id: cash, beneficiary_name: 'Provenance des fonds', payment_method: 'Espèces' },
    out('abonnements', 1500, 'Abonnement de Musandji', { op_date: '2026-12-16T11:00', beneficiary_name: 'Musandji' }),
    out('frais_medicaux', 500, 'Assistance médicale', { op_date: '2026-12-16T12:00', subcategory_id: med, beneficiary_name: 'Assistance médicale' }),
  ];
  for (const t of day16) await createTransaction(q, ctx, t, { force: true });
  await q.query(`INSERT INTO exchange_rates (id, workspace_id, rate_date, from_currency, to_currency, rate, source, created_by) VALUES ($1,$2,'2026-12-15','USD','CDF',2850,'Taux indicatif (démo)',$3), ($4,$2,'2026-12-15','EUR','USD',1.08,'Taux indicatif (démo)',$3)`, [uuid(), ws, ctx.userId, uuid()]);
  return { cashId: cash, banks };
}
