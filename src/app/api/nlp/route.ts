import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { parseNaturalText } from '@/lib/nlp';
import { todayLocal } from '@/lib/dates';
import { findDuplicates } from '@/lib/services/transactions';
import { toCents } from '@/lib/money';

export const dynamic = 'force-dynamic';

/** Analyse locale du texte libre : aucune donnée n'est transmise à un service externe. */
export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const b = await body(req);
    const r = parseNaturalText(String(b.text ?? '').slice(0, 5000), todayLocal(), b.currency || 'USD');
    for (const op of r.ops) {
      const d = await findDuplicates(q, s.ctx.workspaceId, { op_date: op.op_date, op_type: op.op_type, amount: toCents(op.amount), currency: op.currency, beneficiary_name: op.beneficiary_name });
      if (d.length) op.issues.push(`Doublon potentiel : ${d.map((x) => x.number).join(', ')} déjà enregistré(s)`);
    }
    return r;
  }, { mutate: false });
}
