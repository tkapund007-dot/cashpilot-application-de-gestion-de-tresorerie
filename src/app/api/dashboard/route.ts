import { NextRequest } from 'next/server';
import { qp, withAuth } from '@/lib/api';
import { chartsData, computeAlerts, getFullSummary, kpis } from '@/lib/services/analytics';
import { periodRange, PeriodKey, todayLocal, frPeriod } from '@/lib/dates';
import { runDueRecurring } from '@/lib/services/transactions';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const { g, all } = qp(req);
    const range = periodRange((g('period') as PeriodKey) || 'today', todayLocal(), g('from'), g('to'));
    const currency = (g('currency') || 'USD').toUpperCase();
    const full = await getFullSummary(q, s.ctx.workspaceId, {
      from: range.from, to: range.to, currency, cash_ids: all('cash_id'),
      filters: { beneficiary: g('beneficiary'), category_id: g('category_id'), project: g('project') },
    });
    const charts = await chartsData(q, s.ctx.workspaceId, full, range.from, range.to);
    const alerts = await computeAlerts(q, s.ctx.workspaceId);
    return { range, label: frPeriod(range.from, range.to), kpis: kpis(full), charts, alerts, scope: full.scope };
  }, { mutate: false });
}

/** Génération des opérations récurrentes échues (en attente de validation). */
export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => ({ created: await runDueRecurring(q, s.ctx) }));
}
