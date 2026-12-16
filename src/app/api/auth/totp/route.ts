import { NextRequest } from 'next/server';
import QRCode from 'qrcode';
import { body, withAuth } from '@/lib/api';
import { confirmTotp, disableTotp, startTotp } from '@/lib/services/auth';
import { AppError } from '@/lib/services/core';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withAuth(req, 'read', async (q, s) => {
    const b = await body(req);
    if (b.action === 'start') {
      const r = await startTotp(q, s.ctx, s.user.email);
      return { secret: r.secret, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 220 }) };
    }
    if (b.action === 'confirm') { await confirmTotp(q, s.ctx, b.code); return { ok: true }; }
    if (b.action === 'disable') { await disableTotp(q, s.ctx, b.password); return { ok: true }; }
    throw new AppError('Action inconnue');
  });
}
