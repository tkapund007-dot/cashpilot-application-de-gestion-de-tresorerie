/** Sauvegarde chiffrée et restauration dans un nouvel espace : les soldes doivent être identiques. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
process.env.CASHPILOT_DB = 'memory';
process.env.CASHPILOT_DATA_DIR = require('path').join(require('os').tmpdir(), 'cashpilot-test-backup-' + process.pid);
import { getDb, resetDb, Db } from '@/lib/db';
import { setupFirstAdmin } from '@/lib/services/auth';
import { exportWorkspace, sealBackup, openBackup, restoreAsNewWorkspace } from '@/lib/services/backup';
import { getFullSummary } from '@/lib/services/analytics';
import { saveAttachment, readAttachment } from '@/lib/services/attachments';
import { Ctx } from '@/lib/services/core';

let db: Db;
let ctx: Ctx;
let demoWs: string;

beforeAll(async () => {
  db = await getDb();
  const r = await db.tx((q) => setupFirstAdmin(q, { email: 'b@test.cd', full_name: 'Admin', password: 'MotDePasse2026', with_demo: true }));
  const ws = await db.query<any>('SELECT id FROM workspaces WHERE is_demo LIMIT 1');
  demoWs = ws.rows[0].id;
  ctx = { userId: r.userId, userName: 'Admin', workspaceId: demoWs, role: 'admin', perms: ['read', 'write', 'validate', 'close', 'reopen', 'admin', 'export'] };
});
afterAll(async () => { await resetDb(); });

const summary = (ws: string) => getFullSummary(db, ws, { from: '2026-12-15', to: '2026-12-15', currency: 'USD' });

describe('Sauvegarde et restauration', () => {
  it('restaure le scénario de démonstration à l’identique dans un nouvel espace', async () => {
    const tx1 = (await db.query<any>(`SELECT id FROM transactions WHERE workspace_id=$1 ORDER BY seq LIMIT 1`, [demoWs])).rows[0].id;
    await db.tx((q) => saveAttachment(q, ctx, { name: 'bordereau.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 test') }, { transaction_id: tx1, doc_type: 'bordereau' }));
    const sealed = sealBackup(await exportWorkspace(db, demoWs));
    expect(sealed.toString('utf8')).not.toContain('Dépôt TMB'); // contenu chiffré
    const res = await db.tx((q) => restoreAsNewWorkspace(q, ctx, openBackup(sealed), 'Test de restauration'));
    expect(res.workspaceId).not.toBe(demoWs);
    const a = (await summary(demoWs)).summary;
    const b = (await summary(res.workspaceId)).summary;
    for (const k of ['opening', 'total_entrees', 'depots_bancaires', 'autres_decaissements', 'manquants', 'closing'] as const) expect(b[k]).toBe(a[k]);
    expect(b.closing).toBe(880000n);
    // Le justificatif restauré est lisible et intègre
    const att = (await db.query<any>('SELECT id FROM attachments WHERE workspace_id=$1', [res.workspaceId])).rows[0];
    const file = await readAttachment(db, { ...ctx, workspaceId: res.workspaceId }, att.id);
    expect(file.data.toString()).toBe('%PDF-1.4 test');
  });

  it('refuse une sauvegarde altérée', () => {
    const j = JSON.parse(sealBackup({ format: 'cashpilot-backup', version: 1, created_at: '', workspace: {}, tables: { transactions: [] }, files: {}, checksum: 'x' } as any).toString());
    j.data = Buffer.from('abc').toString('base64');
    expect(() => openBackup(Buffer.from(JSON.stringify(j)))).toThrow(/clé maîtresse ou altérée/);
  });
});
