import { NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { body, errorResponse, json } from '@/lib/api';
import { setupFirstAdmin, setupNeeded } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = await getDb();
    return json({ setupNeeded: await setupNeeded(db) });
  } catch (e) { return errorResponse(e); }
}

export async function POST(req: NextRequest) {
  try {
    const db = await getDb();
    const b = await body(req);
    await db.tx((q) => setupFirstAdmin(q, b));
    return json({ ok: true });
  } catch (e) { return errorResponse(e); }
}
