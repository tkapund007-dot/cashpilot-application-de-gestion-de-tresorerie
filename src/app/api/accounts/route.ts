import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { listBankAccounts, listCashAccounts, saveBankAccount, saveCashAccount } from '@/lib/services/accounts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => ({ cash: await listCashAccounts(q, s.ctx.workspaceId), banks: await listBankAccounts(q, s.ctx.workspaceId) }), { mutate: false });
}

export async function POST(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => {
    const b = await body(req);
    return { id: b.type === 'bank' ? await saveBankAccount(q, s.ctx, b) : await saveCashAccount(q, s.ctx, b) };
  });
}
