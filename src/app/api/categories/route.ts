import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { listCategories, saveCategory } from '@/lib/services/accounts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => ({ categories: await listCategories(q, s.ctx.workspaceId) }), { mutate: false });
}
export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => ({ id: await saveCategory(q, s.ctx, await body(req)) }));
}
