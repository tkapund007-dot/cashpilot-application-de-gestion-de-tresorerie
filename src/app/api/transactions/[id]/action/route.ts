import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { cancelTransaction, confirmDeposit, createRecurring, getTxRow, setJustification, validateTransaction } from '@/lib/services/transactions';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: P) {
  const { id } = await params;
  return withAuth(req, 'read', async (q, s) => {
    const b = await body(req);
    switch (b.action) {
      case 'cancel': return cancelTransaction(q, s.ctx, id, b.reason);
      case 'validate': return validateTransaction(q, s.ctx, id);
      case 'justification': await setJustification(q, s.ctx, id, b.status); return { ok: true };
      case 'confirm_deposit': await confirmDeposit(q, s.ctx, id, !!b.confirmed); return { ok: true };
      case 'recurring': {
        const t = await getTxRow(q, s.ctx.workspaceId, id);
        const tpl = { op_type: t.op_type, amount: t.amount, currency: t.currency.trim(), category_id: t.category_id, subcategory_id: t.subcategory_id, beneficiary_name: t.beneficiary_name, label: t.label, source_kind: t.source_kind, source_id: t.source_id, dest_kind: t.dest_kind, dest_id: t.dest_id, payment_method: t.payment_method, project: t.project, authorized_by: t.authorized_by, third_party_bank: t.third_party_bank, op_date: '' };
        return { id: await createRecurring(q, s.ctx, tpl as any, b.frequency, b.next_date, b.end_date) };
      }
      default: throw new AppError('Action inconnue');
    }
  });
}
