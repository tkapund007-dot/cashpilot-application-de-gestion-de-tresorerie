import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { regularizeLoan, repayLoan, updateLoanInfo } from '@/lib/services/loans';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAuth(req, 'read', async (q, s) => {
    const b = await body(req);
    if (b.action === 'repay') return repayLoan(q, s.ctx, id, b);
    if (b.action === 'regularize') return regularizeLoan(q, s.ctx, id, b);
    if (b.action === 'update') { await updateLoanInfo(q, s.ctx, id, b); return { ok: true }; }
    throw new AppError('Action inconnue');
  });
}
