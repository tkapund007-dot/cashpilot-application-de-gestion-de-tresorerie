import { NextRequest } from 'next/server';
import { body, withAuth } from '@/lib/api';
import { buildReport, resolveParams } from '@/lib/reports/data';
import { renderHtml } from '@/lib/reports/html';
import { plainText, whatsappText } from '@/lib/reports/text';

export const dynamic = 'force-dynamic';


export async function POST(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const p = resolveParams(await body(req));
    const d = await buildReport(q, s.ctx.workspaceId, p);
    return { html: renderHtml(d), whatsapp: whatsappText(d), text: plainText(d), params: p, check_ok: d.s.check_ok };
  }, { mutate: false });
}
