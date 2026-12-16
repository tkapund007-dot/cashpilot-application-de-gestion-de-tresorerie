import { NextRequest } from 'next/server';
import { fileResponse, qp, withAuth } from '@/lib/api';
import { autoBackup, exportWorkspace, listAutoBackups, openBackup, readAutoBackup, restoreAsNewWorkspace, sealBackup } from '@/lib/services/backup';
import { audit, AppError } from '@/lib/services/core';
import { todayLocal } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => {
    const { g } = qp(req);
    if (g('list')) return { backups: listAutoBackups(s.ctx.workspaceId) };
    if (g('file')) return fileResponse(readAutoBackup(g('file')!), g('file')!, 'application/octet-stream');
    const b = await exportWorkspace(q, s.ctx.workspaceId);
    await audit(q, s.ctx, 'sauvegarde', s.ctx.workspaceId, 'export', undefined, { transactions: b.tables.transactions.length }, null);
    return fileResponse(sealBackup(b), `cashpilot-sauvegarde-${todayLocal()}.cpbak`, 'application/octet-stream');
  }, { mutate: true });
}

/** Restauration testable : la sauvegarde est restaurée dans un NOUVEL espace de travail. */
export async function POST(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => {
    const { g } = qp(req);
    if (g('run') === 'auto') return { done: await autoBackup(q, true) };
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new AppError('Fichier de sauvegarde manquant');
    const b = openBackup(Buffer.from(await file.arrayBuffer()));
    return restoreAsNewWorkspace(q, s.ctx, b, (form.get('name') as string) || undefined);
  });
}
