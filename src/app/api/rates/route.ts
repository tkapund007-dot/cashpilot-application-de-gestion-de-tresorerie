import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { addRate, listRates } from '@/lib/services/accounts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => ({ rates: await listRates(q, s.ctx.workspaceId) }), { mutate: false });
}
export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => ({ id: await addRate(q, s.ctx, await body(req)) }));
}
