import { NextRequest } from 'next/server';
import { qp, withAuth } from '@/lib/api';
import { listAttachments, saveAttachment } from '@/lib/services/attachments';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const { g } = qp(req);
    const rows = await listAttachments(q, s.ctx.workspaceId, { from: g('from'), to: g('to'), transaction_id: g('transaction_id'), loan_id: g('loan_id'), archived: g('archived') === '1' });
    const unj = await q.query<any>(
      `SELECT t.id, t.number, t.op_date, t.label, t.amount, t.currency, t.justification_status, t.op_type FROM transactions t
       WHERE t.workspace_id=$1 AND t.status='valide' AND t.justification_status<>'justifie'
         AND t.op_type NOT IN ('reception_fonds','approvisionnement','transfert_interne','excedent')
         AND ($2::date IS NULL OR t.op_date >= $2::date) AND ($3::date IS NULL OR t.op_date < ($3::date + 1))
       ORDER BY t.op_date DESC LIMIT 300`, [s.ctx.workspaceId, g('from') ?? null, g('to') ?? null]);
    return { attachments: rows, unjustified: unj.rows.map((x) => ({ ...x, op_date: String(x.op_date).replace(' ', 'T'), currency: x.currency.trim() })) };
  }, { mutate: false });
}

export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const form = await req.formData();
    const files = form.getAll('file').filter((f): f is File => f instanceof File);
    if (!files.length) throw new AppError('Aucun fichier reçu');
    const ids = [];
    for (const f of files) {
      ids.push(await saveAttachment(q, s.ctx, { name: f.name, type: f.type || 'application/octet-stream', data: Buffer.from(await f.arrayBuffer()) }, {
        transaction_id: (form.get('transaction_id') as string) || null, loan_id: (form.get('loan_id') as string) || null, doc_type: (form.get('doc_type') as string) || undefined,
      }));
    }
    return { ids };
  });
}
