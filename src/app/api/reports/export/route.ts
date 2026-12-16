import { NextRequest } from 'next/server';
import { body, fileResponse, withAuth } from '@/lib/api';
import { buildReport, REPORT_LABELS, resolveParams } from '@/lib/reports/data';
import { renderPdf } from '@/lib/reports/pdf';
import { renderXlsx } from '@/lib/reports/xlsx';
import { renderDocx } from '@/lib/reports/docx';
import { renderHtml } from '@/lib/reports/html';
import { plainText, whatsappText } from '@/lib/reports/text';
import { audit } from '@/lib/services/core';
import { sha256, uuid } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withAuth(req, 'export', async (q, s) => {
    const b = await body(req);
    const p = resolveParams(b);
    const d = await buildReport(q, s.ctx.workspaceId, p);
    const base = `${REPORT_LABELS[p.type].replace(/\s+/g, '_')}_${p.from}_${p.to}_${p.currency}`.normalize('NFD').replace(/[̀-ͯ]/g, '');
    let out: Buffer, mime: string, ext: string;
    switch (b.format) {
      case 'pdf': out = await renderPdf(d); mime = 'application/pdf'; ext = 'pdf'; break;
      case 'xlsx': out = await renderXlsx(d); mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; ext = 'xlsx'; break;
      case 'docx': out = await renderDocx(d); mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; ext = 'docx'; break;
      case 'html': out = Buffer.from(renderHtml(d, !!b.print)); mime = 'text/html; charset=utf-8'; ext = 'html'; break;
      default: out = Buffer.from(p.type === 'whatsapp' ? whatsappText(d) : plainText(d), 'utf8'); mime = 'text/plain; charset=utf-8'; ext = 'txt';
    }
    await q.query('INSERT INTO reports (id, workspace_id, report_type, format, period_start, period_end, currency, params, sha256, generated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [uuid(), s.ctx.workspaceId, p.type, ext, p.from, p.to, p.currency, JSON.stringify(p), sha256(out), s.ctx.userId]);
    await audit(q, s.ctx, 'rapport', null, 'export', undefined, { type: p.type, format: ext, periode: `${p.from} → ${p.to}`, devise: p.currency }, null);
    return fileResponse(out, `${base}.${ext}`, mime, ext === 'pdf' && !!b.inline);
  });
}
