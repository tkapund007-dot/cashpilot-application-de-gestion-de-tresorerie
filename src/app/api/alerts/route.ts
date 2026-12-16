import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api';
import { computeAlerts } from '@/lib/services/analytics';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => ({ alerts: await computeAlerts(q, s.ctx.workspaceId) }));
}
