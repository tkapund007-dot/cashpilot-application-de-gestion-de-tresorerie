import { NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { body, clientIp, errorResponse, json, sessionCookie } from '@/lib/api';
import { login, ABSOLUTE_HOURS } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const db = await getDb();
    const b = await body(req);
    const r = await login(db, b.email, b.password, clientIp(req), req.headers.get('user-agent') ?? '');
    return json({ ok: true, mfaRequired: r.mfaRequired }, 200, { 'Set-Cookie': sessionCookie(r.token, ABSOLUTE_HOURS * 3600) });
  } catch (e) { return errorResponse(e); }
}
