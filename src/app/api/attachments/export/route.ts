import { NextRequest } from 'next/server';
import { fileResponse, qp, withAuth } from '@/lib/api';
import { exportAttachmentsZip } from '@/lib/services/attachments';
import { todayLocal } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'export', async (q, s) => {
    const { g } = qp(req);
    const from = g('from') ?? '2000-01-01', to = g('to') ?? todayLocal();
    const zip = await exportAttachmentsZip(q, s.ctx, from, to);
    return fileResponse(zip, `justificatifs_${from}_${to}.zip`, 'application/zip');
  }, { mutate: true });
}
