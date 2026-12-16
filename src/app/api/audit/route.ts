import { NextRequest } from 'next/server';
import { qp, withAuth } from '@/lib/api';
import { loginHistory } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const { g } = qp(req);
    if (g('kind') === 'logins') return { logins: await loginHistory(q, s.ctx) };
    if (g('kind') === 'reports') {
      const r = await q.query<any>('SELECT r.*, u.full_name FROM reports r LEFT JOIN users u ON u.id=r.generated_by WHERE r.workspace_id=$1 ORDER BY generated_at DESC LIMIT 200', [s.ctx.workspaceId]);
      return { reports: r.rows };
    }
    if (g('kind') === 'archives') {
      const r = await q.query<any>(`SELECT id, number, op_date, op_type, amount, currency, label, beneficiary_name, cancel_reason, updated_at FROM transactions WHERE workspace_id=$1 AND status='annulee' ORDER BY updated_at DESC LIMIT 500`, [s.ctx.workspaceId]);
      return { cancelled: r.rows.map((x) => ({ ...x, op_date: String(x.op_date).replace(' ', 'T'), currency: x.currency.trim() })) };
    }
    const params: unknown[] = [s.ctx.workspaceId];
    let where = 'workspace_id=$1';
    if (g('entity')) { params.push(g('entity')); where += ` AND entity=$${params.length}`; }
    if (g('action')) { params.push(g('action')); where += ` AND action=$${params.length}`; }
    if (g('q')) { params.push(`%${g('q')}%`); where += ` AND (user_name ILIKE $${params.length} OR reason ILIKE $${params.length} OR entity_id ILIKE $${params.length} OR new_value::text ILIKE $${params.length})`; }
    const r = await q.query<any>(`SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT 500`, params);
    return { logs: r.rows };
  }, { mutate: false });
}
