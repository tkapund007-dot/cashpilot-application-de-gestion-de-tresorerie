import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { createLoan, listLoans } from '@/lib/services/loans';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => ({ loans: await listLoans(q, s.ctx.workspaceId) }), { mutate: false });
}
export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const b = await body(req);
    return createLoan(q, s.ctx, b, !!b.force);
  });
}
