import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { addReconciliation } from '@/lib/services/accounts';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withAuth(req, 'close', async (q, s) => addReconciliation(q, s.ctx, await body(req)));
}
