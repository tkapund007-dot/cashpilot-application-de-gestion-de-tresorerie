import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { audit, getSettings, AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const w = (await q.query<any>('SELECT name, reference_currency, is_demo FROM workspaces WHERE id=$1', [s.ctx.workspaceId])).rows[0];
    return { settings: await getSettings(q, s.ctx.workspaceId), workspace: { ...w, reference_currency: w.reference_currency.trim() } };
  }, { mutate: false });
}

export async function PUT(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => {
    const b = await body(req);
    const old = await getSettings(q, s.ctx.workspaceId);
    const next = { ...old, ...(b.settings ?? {}) };
    if (next.report?.logo_data_url && next.report.logo_data_url.length > 400_000) throw new AppError('Logo trop volumineux (300 Ko maximum)');
    if (!(Number(next.auto_lock_minutes) >= 1 && Number(next.auto_lock_minutes) <= 60)) throw new AppError('Verrouillage automatique : entre 1 et 60 minutes');
    await q.query('UPDATE workspaces SET settings=$2 WHERE id=$1', [s.ctx.workspaceId, JSON.stringify(next)]);
    if (b.workspace?.name || b.workspace?.reference_currency) {
      await q.query('UPDATE workspaces SET name=COALESCE($2,name), reference_currency=COALESCE($3,reference_currency) WHERE id=$1', [s.ctx.workspaceId, b.workspace.name || null, b.workspace.reference_currency || null]);
    }
    await audit(q, s.ctx, 'parametres', s.ctx.workspaceId, 'modification', { ...old, report: { ...old.report, logo_data_url: old.report.logo_data_url ? '[logo]' : '' } }, { ...next, report: { ...next.report, logo_data_url: next.report.logo_data_url ? '[logo]' : '' }, workspace: b.workspace }, null);
    return { ok: true };
  });
}
