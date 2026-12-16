import { NextRequest } from 'next/server';
import { body, qp, withAuth } from '@/lib/api';
import { buildWhere, createTransaction, rowDate } from '@/lib/services/transactions';
import { getFullSummary } from '@/lib/services/analytics';
import { periodRange, PeriodKey, todayLocal } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const { g } = qp(req);
    const ws = s.ctx.workspaceId;
    let from = g('from'), to = g('to');
    if (g('period') && g('period') !== 'custom') ({ from, to } = periodRange(g('period') as PeriodKey, todayLocal()));
    const f = { from, to, currency: g('currency'), status: g('status') || 'all', op_type: g('op_type'), category_id: g('category_id'), beneficiary: g('beneficiary'), project: g('project'), account_id: g('account_id'), search: g('q'), justification: g('justification'), category_name: g('category_name') };
    // Filtre par rubrique de tableau de bord (indicateur cliquable)
    let ids: string[] | null = null;
    if (g('bucket') && f.currency) {
      const full = await getFullSummary(q, ws, { from: from ?? '2000-01-01', to: to ?? todayLocal(), currency: f.currency, filters: { beneficiary: f.beneficiary, category_id: f.category_id, project: f.project } });
      const GROUPS: Record<string, string[]> = {
        autres_decaissements: ['depenses_effectives', 'prets_accordes'],
        entrees: ['entrees_externes', 'recouvrements', 'retraits_bancaires', 'transferts_entrants'],
        transferts: ['transferts_entrants', 'transferts_sortants', 'retraits_bancaires'],
        anomalies: ['manquants', 'excedents', 'regularisations'],
      };
      const wanted = g('bucket')!.split(',').flatMap((b) => GROUPS[b] ?? [b]);
      ids = full.summary.movements.filter((m) => wanted.includes('tous') || wanted.includes(m.bucket) || (wanted.includes('sans_justificatif') && m.delta < 0n && m.bucket !== 'interne' && m.tx.justification_status !== 'justifie')).map((m) => m.tx.id);
    }
    const { where, params } = buildWhere(ws, f);
    let w = where;
    if (ids) { params.push(ids); w += ` AND t.id = ANY($${params.length}::uuid[])`; }
    const limit = Math.min(Number(g('limit') || 200), 1000);
    const offset = Number(g('offset') || 0);
    const r = await q.query<any>(
      `SELECT t.id, t.number, t.op_date, t.op_type, t.amount, t.currency, t.dest_amount, t.dest_currency, t.label, t.beneficiary_name, t.status, t.justification_status,
         t.project, t.payment_method, t.reference, t.source_kind, t.source_id, t.dest_kind, t.dest_id, t.loan_id, t.deposit_confirmed, t.third_party_bank, t.version,
         COALESCE(pc.name, c.name) AS category, sc.name AS subcategory,
         (SELECT COUNT(*)::int FROM attachments a WHERE a.transaction_id=t.id AND NOT a.is_archived) AS attachments,
         (SELECT SUM(e.amount) FROM transaction_entries e WHERE e.transaction_id=t.id AND e.account_kind='cash') AS cash_delta
       FROM transactions t LEFT JOIN categories c ON c.id=t.category_id LEFT JOIN categories pc ON pc.id=c.parent_id LEFT JOIN categories sc ON sc.id=t.subcategory_id
       WHERE ${w} ORDER BY t.op_date DESC, t.seq DESC LIMIT ${limit} OFFSET ${offset}`, params);
    const c = await q.query<any>(`SELECT COUNT(*)::int AS n FROM transactions t WHERE ${w}`, params);
    return { total: c.rows[0].n, rows: r.rows.map((x) => ({ ...x, op_date: rowDate(x.op_date), currency: x.currency.trim(), dest_currency: x.dest_currency?.trim() ?? null })) };
  }, { mutate: false });
}

export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const b = await body(req);
    return createTransaction(q, s.ctx, b.payload ?? b, { force: !!b.force, sourceTxId: b.source_tx_id });
  });
}
