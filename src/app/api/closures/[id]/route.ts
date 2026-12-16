import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { reopenClosure } from '@/lib/services/closures';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAuth(req, 'reopen', async (q, s) => {
    const b = await body(req);
    await reopenClosure(q, s.ctx, id, b.reason);
    return { ok: true };
  });
}
