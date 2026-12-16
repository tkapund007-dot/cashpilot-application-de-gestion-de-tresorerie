/**
 * Scénario de test financier obligatoire (section 16 du cahier des charges),
 * exécuté sur une vraie base PostgreSQL (PGlite en mémoire) avec les services de l'application.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
process.env.CASHPILOT_DB = 'memory';
process.env.CASHPILOT_DATA_DIR = require('path').join(require('os').tmpdir(), 'cashpilot-test-' + process.pid);
import { getDb, resetDb, Db } from '@/lib/db';
import { setupFirstAdmin } from '@/lib/services/auth';
import { getFullSummary } from '@/lib/services/analytics';
import { formatMoney } from '@/lib/money';
import { Ctx } from '@/lib/services/core';

let db: Db;
let ws: string;
let ctx: Ctx;
const usd = (c: bigint) => formatMoney(c, 'USD');

beforeAll(async () => {
  db = await getDb();
  const r = await db.tx((q) => setupFirstAdmin(q, { email: 'admin@test.cd', full_name: 'Admin Test', password: 'MotDePasse2026' }));
  const w = await db.query<any>(`SELECT id FROM workspaces WHERE is_demo`);
  ws = w.rows[0].id;
  ctx = { userId: r.userId, userName: 'Admin Test', workspaceId: ws, role: 'admin', perms: ['read', 'write', 'validate', 'close', 'reopen', 'admin', 'export'] };
});
afterAll(async () => { await resetDb(); });

describe('Scénario obligatoire — 15 décembre 2026', () => {
  it('produit les résultats attendus', async () => {
    const f = await getFullSummary(db, ws, { from: '2026-12-15', to: '2026-12-15', currency: 'USD' });
    const s = f.summary;
    expect(usd(s.opening)).toBe('356 000,00 USD');
    expect(usd(s.depots_bancaires)).toBe('320 000,00 USD');
    expect(usd(s.autres_decaissements)).toBe('21 000,00 USD');
    expect(usd(s.manquants)).toBe('6 200,00 USD');
    expect(usd(s.closing)).toBe('8 800,00 USD');
    expect(usd(s.prets_accordes)).toBe('5 000,00 USD');
    expect(s.check_ok).toBe(true);
    expect(f.physical.declared).toBe(880000n);
    expect(f.physical.gap).toBe(0n);
  });
});

describe('Scénario obligatoire — 16 décembre 2026', () => {
  it('reporte le solde de clôture et calcule la journée', async () => {
    const f = await getFullSummary(db, ws, { from: '2026-12-16', to: '2026-12-16', currency: 'USD' });
    const s = f.summary;
    expect(usd(s.opening)).toBe('8 800,00 USD');
    expect(usd(s.entrees_externes)).toBe('18 000,00 USD');
    expect(usd(s.autres_decaissements)).toBe('2 000,00 USD');
    expect(usd(s.closing)).toBe('24 800,00 USD');
  });
});

describe('Résultats consolidés 15–16 décembre 2026', () => {
  it('vérifie 374 000 = 320 000 + 23 000 + 6 200 + 24 800', async () => {
    const f = await getFullSummary(db, ws, { from: '2026-12-15', to: '2026-12-16', currency: 'USD' });
    const s = f.summary;
    expect(usd(s.fonds_a_gerer)).toBe('374 000,00 USD');
    expect(usd(s.depots_bancaires)).toBe('320 000,00 USD');
    expect(usd(s.autres_decaissements)).toBe('23 000,00 USD');
    expect(usd(s.manquants)).toBe('6 200,00 USD');
    expect(usd(s.closing)).toBe('24 800,00 USD');
    expect(usd(f.receivables)).toBe('5 000,00 USD');
    expect(s.fonds_a_gerer).toBe(s.depots_bancaires + s.autres_decaissements + s.manquants + s.closing);
    // Le solde d'ouverture n'est jamais compté comme une entrée
    expect(usd(s.total_entrees)).toBe('18 000,00 USD');
    // Avoirs bancaires théoriques
    expect(usd(f.bankTheoretical)).toBe('320 000,00 USD');
  });
});
