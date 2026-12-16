import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { getTxRow, rowDate, updateTransaction } from '@/lib/services/transactions';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: P) {
  const { id } = await params;
  return withAuth(req, 'read', async (q, s) => {
    const t = await getTxRow(q, s.ctx.workspaceId, id);
    const entries = await q.query<any>('SELECT account_kind, account_ref, currency, amount FROM transaction_entries WHERE transaction_id=$1 ORDER BY amount', [id]);
    const att = await q.query<any>('SELECT id, doc_type, filename, mime, size_bytes, created_at FROM attachments WHERE transaction_id=$1 AND NOT is_archived ORDER BY created_at', [id]);
    const log = await q.query<any>(`SELECT * FROM audit_logs WHERE workspace_id=$1 AND entity='transaction' AND entity_id=$2 ORDER BY created_at`, [s.ctx.workspaceId, id]);
    const names = await q.query<any>(`SELECT id, name FROM cash_accounts WHERE workspace_id=$1 UNION ALL SELECT id, bank_name || ' — ' || account_label FROM bank_accounts WHERE workspace_id=$1 UNION ALL SELECT id, debtor_name FROM loans WHERE workspace_id=$1 UNION ALL SELECT id, name FROM categories WHERE workspace_id=$1`, [s.ctx.workspaceId]);
    const nm = new Map(names.rows.map((r) => [r.id, r.name]));
    const users = await q.query<any>('SELECT id, full_name FROM users WHERE id = ANY($1::uuid[])', [[t.created_by, t.validated_by, t.updated_by].filter(Boolean)]);
    const un = new Map(users.rows.map((u) => [u.id, u.full_name]));
    return {
      tx: { ...t, op_date: rowDate(t.op_date), currency: t.currency.trim(), dest_currency: t.dest_currency?.trim() ?? null, created_by_name: un.get(t.created_by), validated_by_name: un.get(t.validated_by), updated_by_name: un.get(t.updated_by) },
      entries: entries.rows.map((e) => ({ ...e, currency: e.currency.trim(), account_name: nm.get(e.account_ref) ?? null })),
      attachments: att.rows,
      history: log.rows,
    };
  }, { mutate: false });
}

export async function PUT(req: NextRequest, { params }: P) {
  const { id } = await params;
  return withAuth(req, 'write', async (q, s) => {
    const b = await body(req);
    return updateTransaction(q, s.ctx, id, b.payload, b.reason);
  });
}
