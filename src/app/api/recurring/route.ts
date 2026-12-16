import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { audit, AppError } from '@/lib/services/core';
import { runDueRecurring } from '@/lib/services/transactions';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const r = await q.query<any>('SELECT * FROM recurring_operations WHERE workspace_id=$1 ORDER BY is_active DESC, next_date', [s.ctx.workspaceId]);
    return { items: r.rows };
  }, { mutate: false });
}

export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const b = await body(req);
    if (b.action === 'run') return { created: await runDueRecurring(q, s.ctx) };
    if (b.action === 'toggle') {
      const r = await q.query<any>('UPDATE recurring_operations SET is_active=NOT is_active WHERE id=$1 AND workspace_id=$2 RETURNING is_active', [b.id, s.ctx.workspaceId]);
      if (!r.rows[0]) throw new AppError('Récurrence introuvable', 404);
      await audit(q, s.ctx, 'recurrence', b.id, r.rows[0].is_active ? 'activation' : 'desactivation', undefined, undefined, null);
      return { ok: true };
    }
    throw new AppError('Action inconnue');
  });
}
