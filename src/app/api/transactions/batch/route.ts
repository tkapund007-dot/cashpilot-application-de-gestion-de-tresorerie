import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { createTransaction, TxPayload } from '@/lib/services/transactions';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

/** Enregistrement de plusieurs opérations en une seule transaction atomique (tout ou rien). */
export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const b = await body<{ items: TxPayload[]; force?: boolean }>(req);
    if (!Array.isArray(b.items) || !b.items.length) throw new AppError('Aucune opération à enregistrer');
    if (b.items.length > 500) throw new AppError('500 opérations maximum par lot');
    const results = [];
    for (const [i, it] of b.items.entries()) {
      try {
        results.push(await createTransaction(q, s.ctx, it, { force: !!b.force }));
      } catch (e: any) {
        throw new AppError(`Ligne ${i + 1} : ${e.message}`, e.status ?? 400, e.code, { line: i + 1, details: e.details });
      }
    }
    return { created: results };
  });
}
