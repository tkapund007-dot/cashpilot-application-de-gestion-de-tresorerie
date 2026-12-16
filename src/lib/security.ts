/**
 * Primitives de sécurité : identifiants, hachage des mots de passe (scrypt),
 * chiffrement au repos (AES-256-GCM) et double authentification TOTP (RFC 6238).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { dataDir } from './db';

export const uuid = () => crypto.randomUUID();
export const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

// ---------------- Mots de passe ----------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, n, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

export function passwordPolicy(pw: string): string | null {
  if (!pw || pw.length < 10) return 'Le mot de passe doit contenir au moins 10 caractères';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Le mot de passe doit contenir des lettres et des chiffres';
  return null;
}

// ---------------- Chiffrement au repos ----------------
let cachedKey: Buffer | null = null;

/** Clé maîtresse : variable CASHPILOT_MASTER_KEY (64 hex) ou fichier data/master.key généré au 1er lancement. */
export function masterKey(): Buffer {
  if (cachedKey) return cachedKey;
  const env = process.env.CASHPILOT_MASTER_KEY;
  if (env && /^[0-9a-f]{64}$/i.test(env)) {
    cachedKey = Buffer.from(env, 'hex');
    return cachedKey;
  }
  const file = path.join(dataDir(), 'master.key');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  cachedKey = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  return cachedKey;
}

export function encryptBuffer(plain: Buffer): { data: Buffer; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { data, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

export function decryptBuffer(data: Buffer, iv: string, tag: string): Buffer {
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export function encryptText(s: string): string {
  const { data, iv, tag } = encryptBuffer(Buffer.from(s, 'utf8'));
  return `${iv}.${tag}.${data.toString('base64')}`;
}
export function decryptText(s: string): string {
  const [iv, tag, data] = s.split('.');
  return decryptBuffer(Buffer.from(data, 'base64'), iv, tag).toString('utf8');
}

export function maskAccountNumber(n: string): string {
  const clean = n.replace(/\s/g, '');
  if (clean.length <= 4) return '••••';
  return `•••• ${clean.slice(-4)}`;
}

// ---------------- TOTP (double authentification) ----------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('Secret TOTP invalide');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function totpCode(secret: string, time = Date.now(), step = 30, digits = 6): string {
  const counter = Math.floor(time / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return (bin % 10 ** digits).toString().padStart(digits, '0');
}

export function verifyTotp(secret: string, code: string, window = 1): boolean {
  const c = (code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  for (let w = -window; w <= window; w++) {
    if (totpCode(secret, Date.now() + w * 30000) === c) return true;
  }
  return false;
}

export function otpauthUri(secret: string, account: string): string {
  return `otpauth://totp/${encodeURIComponent('CashPilot:' + account)}?secret=${secret}&issuer=CashPilot&algorithm=SHA1&digits=6&period=30`;
}
