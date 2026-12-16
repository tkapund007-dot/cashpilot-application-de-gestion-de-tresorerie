import { NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { body, errorResponse, json } from '@/lib/api';
import { COOKIE, unlock } from '@/lib/services/auth';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(COOKIE)?.value;
    if (!token) throw new AppError('Session expirée', 401, 'AUTH');
    const b = await body(req);
    await unlock(await getDb(), token, b.password);
    return json({ ok: true });
  } catch (e) { return errorResponse(e); }
}
