import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { changePassword } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const b = await body(req);
    await changePassword(q, s.ctx, b.current, b.next, s.sessionId);
    return { ok: true };
  });
}
