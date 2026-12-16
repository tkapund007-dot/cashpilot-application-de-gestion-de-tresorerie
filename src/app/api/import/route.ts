import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api';
import { parseCsv, parseXlsx, previewImport } from '@/lib/services/importer';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withAuth(req, 'write', async (q, s) => {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new AppError('Fichier manquant');
    if (file.size > 5 * 1024 * 1024) throw new AppError('Fichier trop volumineux (5 Mo maximum)');
    const buf = Buffer.from(await file.arrayBuffer());
    const rows = /\.xlsx$/i.test(file.name) ? await parseXlsx(buf) : parseCsv(buf.toString('utf8'));
    if (rows.length > 1001) throw new AppError('1 000 lignes maximum par importation');
    return { rows: await previewImport(q, s.ctx.workspaceId, rows) };
  }, { mutate: false });
}
