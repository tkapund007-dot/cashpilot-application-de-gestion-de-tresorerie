import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api';
import { listMyWorkspaces } from '@/lib/services/auth';
import { getSettings } from '@/lib/services/core';
import { todayLocal } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const settings = await getSettings(q, s.ctx.workspaceId);
    return {
      user: s.user,
      workspace: s.workspace,
      role: s.ctx.role,
      perms: s.ctx.perms,
      workspaces: await listMyWorkspaces(q, s.user.id),
      today: todayLocal(),
      auto_lock_minutes: settings.auto_lock_minutes,
    };
  });
}
