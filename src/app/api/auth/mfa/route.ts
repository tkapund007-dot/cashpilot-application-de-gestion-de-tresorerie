import { NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { body, clientIp, errorResponse, json } from '@/lib/api';
import { COOKIE, verifyMfa } from '@/lib/services/auth';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const db = await getDb();
    const token = req.cookies.get(COOKIE)?.value;
    if (!token) throw new AppError('Session expirée', 401);
    const b = await body(req);
    await verifyMfa(db, token, b.code, clientIp(req), req.headers.get('user-agent') ?? '');
    return json({ ok: true });
  } catch (e) { return errorResponse(e); }
}
