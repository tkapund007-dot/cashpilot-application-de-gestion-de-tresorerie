import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { addMember, listMembers, updateMember } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => ({ users: await listMembers(q, s.ctx) }), { mutate: false });
}
export async function POST(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => ({ id: await addMember(q, s.ctx, await body(req)) }));
}
export async function PUT(req: NextRequest) {
  return withAuth(req, 'admin', async (q, s) => {
    const b = await body(req);
    await updateMember(q, s.ctx, b.user_id, b);
    return { ok: true };
  });
}
