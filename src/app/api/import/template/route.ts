import { NextRequest } from 'next/server';
import { fileResponse, withAuth } from '@/lib/api';
import { importTemplateCsv } from '@/lib/services/importer';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAuth(req, 'read', async () => fileResponse(importTemplateCsv(), 'modele_import_cashpilot.csv', 'text/csv; charset=utf-8'), { mutate: false });
}
