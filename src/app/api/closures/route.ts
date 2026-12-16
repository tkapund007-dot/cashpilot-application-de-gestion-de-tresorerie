import { NextRequest } from 'next/server';
import { body, qp, withAuth } from '@/lib/api';
import { closeDay, closurePreview, listClosures } from '@/lib/services/closures';
import { getSettings } from '@/lib/services/core';
import { DEFAULT_DENOMINATIONS } from '@/lib/engine';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const { g } = qp(req);
    const res: any = { closures: await listClosures(q, s.ctx.workspaceId, g('cash_id')) };
    if (g('cash_id') && g('date')) {
      const { _theoreticalCents, _parts, ...pv } = await closurePreview(q, s.ctx.workspaceId, g('cash_id')!, g('date')!);
      const settings = await getSettings(q, s.ctx.workspaceId);
      res.preview = pv;
      res.denominations = pv.account.currency === 'USD' ? DEFAULT_DENOMINATIONS.USD : settings.denominations[pv.account.currency] ?? DEFAULT_DENOMINATIONS[pv.account.currency] ?? [];
    }
    return res;
  }, { mutate: false });
}

export async function POST(req: NextRequest) {
  return withAuth(req, 'close', async (q, s) => closeDay(q, s.ctx, await body(req)));
}
