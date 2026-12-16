import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api';
import { bankHistory } from '@/lib/services/accounts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAuth(req, 'read', async (q, s) => {
    const rec = await q.query<any>('SELECT * FROM reconciliations WHERE workspace_id=$1 AND bank_account_id=$2 ORDER BY statement_date DESC', [s.ctx.workspaceId, id]);
    return { history: await bankHistory(q, s.ctx.workspaceId, id), reconciliations: rec.rows };
  }, { mutate: false });
}
