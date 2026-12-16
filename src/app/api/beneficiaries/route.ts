import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api';
import { listBeneficiaries } from '@/lib/services/accounts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const projects = await q.query<any>(`SELECT DISTINCT project FROM transactions WHERE workspace_id=$1 AND project IS NOT NULL ORDER BY project`, [s.ctx.workspaceId]);
    const auth = await q.query<any>(`SELECT DISTINCT authorized_by FROM transactions WHERE workspace_id=$1 AND authorized_by IS NOT NULL ORDER BY authorized_by`, [s.ctx.workspaceId]);
    return { beneficiaries: await listBeneficiaries(q, s.ctx.workspaceId), projects: projects.rows.map((r) => r.project), authorizers: auth.rows.map((r) => r.authorized_by) };
  }, { mutate: false });
}
