import { NextRequest } from 'next/server';
import { body, fileResponse, qp, withAuth } from '@/lib/api';
import { archiveAttachment, readAttachment } from '@/lib/services/attachments';
import { audit } from '@/lib/services/core';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

/** Accès restreint : uniquement via session authentifiée, jamais par lien public. */
export async function GET(req: NextRequest, { params }: P) {
  const { id } = await params;
  return withAuth(req, 'read', async (q, s) => {
    const { meta, data } = await readAttachment(q, s.ctx, id);
    await audit(q, s.ctx, 'justificatif', id, 'consultation', undefined, undefined, null);
    return fileResponse(data, meta.filename, meta.mime, qp(req).g('download') !== '1');
  }, { mutate: true });
}

export async function POST(req: NextRequest, { params }: P) {
  const { id } = await params;
  return withAuth(req, 'write', async (q, s) => {
    const b = await body(req);
    await archiveAttachment(q, s.ctx, id, b.reason);
    return { ok: true };
  });
}
