import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { switchWorkspace } from '@/lib/services/auth';
import { AppError, audit, createWorkspace, requirePerm } from '@/lib/services/core';
import { seedDemoWorkspace } from '@/lib/services/demo';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const b = await body(req);
    if (b.action === 'create') {
      requirePerm(s.ctx, 'admin');
      if (!b.name?.trim()) throw new AppError('Nom obligatoire');
      const id = await createWorkspace(q, b.name.trim(), false, s.user.id);
      await audit(q, { ...s.ctx, workspaceId: id }, 'espace', id, 'creation', undefined, { name: b.name }, null);
      await switchWorkspace(q, s, id);
      return { id };
    }
    if (b.action === 'create_demo') {
      requirePerm(s.ctx, 'admin');
      const r = await seedDemoWorkspace(q, s.user.id, s.user.full_name);
      await switchWorkspace(q, s, r.workspaceId);
      return { id: r.workspaceId };
    }
    await switchWorkspace(q, s, b.workspace_id);
    return { ok: true };
  });
}
