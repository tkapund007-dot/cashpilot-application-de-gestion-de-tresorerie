import { NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { errorResponse, json, sessionCookie } from '@/lib/api';
import { COOKIE, logout } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(COOKIE)?.value;
    if (token) await logout(await getDb(), token);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  } catch (e) { return errorResponse(e); }
}
