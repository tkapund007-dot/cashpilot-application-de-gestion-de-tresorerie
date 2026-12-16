/**
 * Sauvegardes : export complet chiffré d'un espace de travail, sauvegarde automatique quotidienne
 * et restauration testable dans un NOUVEL espace (aucun écrasement des données en place).
 */
import fs from 'fs';
import path from 'path';
import { Queryable, dataDir } from '../db';
import { uuid, encryptBuffer, decryptBuffer, sha256 } from '../security';
import { todayLocal } from '../dates';
import { AppError, Ctx, audit, requirePerm } from './core';

const TABLES = ['categories', 'beneficiaries', 'cash_accounts', 'bank_accounts', 'loans', 'transactions', 'transaction_entries', 'repayments', 'attachments', 'exchange_rates', 'cash_closures', 'reconciliations', 'recurring_operations', 'reports'];

export interface BackupFile {
  format: 'cashpilot-backup';
  version: 1;
  created_at: string;
  workspace: any;
  tables: Record<string, any[]>;
  files: Record<string, string>; // storage_key -> contenu chiffré (base64)
  checksum: string;
}

export async function exportWorkspace(q: Queryable, ws: string): Promise<BackupFile> {
  const w = (await q.query<any>('SELECT * FROM workspaces WHERE id=$1', [ws])).rows[0];
  const tables: Record<string, any[]> = {};
  for (const t of TABLES) {
    const order = t === 'categories' ? 'ORDER BY parent_id NULLS FIRST' : t === 'transactions' ? 'ORDER BY seq' : '';
    tables[t] = (await q.query<any>(`SELECT * FROM ${t} WHERE workspace_id=$1 ${order}`, [ws])).rows;
  }
  const files: Record<string, string> = {};
  for (const a of tables.attachments) {
    const p = path.join(dataDir(), 'attachments', a.storage_key);
    if (fs.existsSync(p)) files[a.storage_key] = fs.readFileSync(p).toString('base64');
  }
  const body = { format: 'cashpilot-backup' as const, version: 1 as const, created_at: new Date().toISOString(), workspace: w, tables, files };
  return { ...body, checksum: sha256(JSON.stringify(body.tables)) };
}

export function sealBackup(b: BackupFile): Buffer {
  const enc = encryptBuffer(Buffer.from(JSON.stringify(b), 'utf8'));
  return Buffer.from(JSON.stringify({ format: 'cashpilot-backup-enc', iv: enc.iv, tag: enc.tag, data: enc.data.toString('base64') }), 'utf8');
}

export function openBackup(buf: Buffer): BackupFile {
  let j: any;
  try { j = JSON.parse(buf.toString('utf8')); } catch { throw new AppError('Fichier de sauvegarde illisible'); }
  if (j.format === 'cashpilot-backup-enc') {
    try { j = JSON.parse(decryptBuffer(Buffer.from(j.data, 'base64'), j.iv, j.tag).toString('utf8')); } catch { throw new AppError('Sauvegarde chiffrée avec une autre clé maîtresse ou altérée'); }
  }
  if (j.format !== 'cashpilot-backup') throw new AppError('Format de sauvegarde non reconnu');
  if (sha256(JSON.stringify(j.tables)) !== j.checksum) throw new AppError('Somme de contrôle invalide : sauvegarde corrompue');
  return j;
}

/** Restaure dans un nouvel espace de travail (identifiants régénérés) : test de restauration sans risque. */
export async function restoreAsNewWorkspace(q: Queryable, ctx: Ctx, b: BackupFile, name?: string) {
  requirePerm(ctx, 'admin');
  const map = new Map<string, string>();
  const newWs = uuid();
  map.set(b.workspace.id, newWs);
  for (const t of TABLES) for (const r of b.tables[t] ?? []) if (r.id && typeof r.id === 'string' && r.id.length === 36) map.set(r.id, uuid());
  const remap = (v: any): any => {
    if (typeof v === 'string') return map.get(v) ?? v;
    if (Array.isArray(v)) return v.map(remap);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x)]));
    return v;
  };
  await q.query('INSERT INTO workspaces (id, name, is_demo, reference_currency, settings) VALUES ($1,$2,$3,$4,$5)', [newWs, name || `${b.workspace.name} (restauration ${todayLocal()})`, b.workspace.is_demo, b.workspace.reference_currency, JSON.stringify(b.workspace.settings ?? {})]);
  await q.query('INSERT INTO workspace_members (workspace_id, user_id, role_code) VALUES ($1,$2,$3)', [newWs, ctx.userId, 'admin']);
  const counts: Record<string, number> = {};
  for (const t of TABLES) {
    const rows = b.tables[t] ?? [];
    counts[t] = rows.length;
    for (const raw of rows) {
      const r = remap(raw);
      if (t === 'attachments') {
        const oldKey = raw.storage_key;
        const newKey = `${newWs}/${r.id}.bin`;
        if (b.files[oldKey]) {
          const p = path.join(dataDir(), 'attachments', newKey);
          fs.mkdirSync(path.dirname(p), { recursive: true });
          fs.writeFileSync(p, Buffer.from(b.files[oldKey], 'base64'), { mode: 0o600 });
        }
        r.storage_key = newKey;
      }
      if (t === 'reports' || t === 'attachments' || t === 'transactions') {
        // champs JSON / sans changement particulier
      }
      const cols = Object.keys(r);
      const vals = cols.map((c) => (r[c] !== null && typeof r[c] === 'object' ? JSON.stringify(r[c]) : r[c]));
      await q.query(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, vals);
    }
  }
  await audit(q, { ...ctx, workspaceId: newWs }, 'sauvegarde', newWs, 'restauration', undefined, { source: b.workspace.name, date_sauvegarde: b.created_at, lignes: counts }, null);
  return { workspaceId: newWs, counts };
}

/** Sauvegarde automatique quotidienne de tous les espaces (conservation : 30 jours). */
export async function autoBackup(q: Queryable, force = false): Promise<string | null> {
  const dir = path.join(dataDir(), 'backups');
  const day = todayLocal();
  const marker = path.join(dir, `.last-${day}`);
  if (!force && fs.existsSync(marker)) return null;
  fs.mkdirSync(dir, { recursive: true });
  const wss = (await q.query<any>('SELECT id, name FROM workspaces')).rows;
  for (const w of wss) {
    const b = await exportWorkspace(q, w.id);
    fs.writeFileSync(path.join(dir, `cashpilot-${day}-${w.id.slice(0, 8)}.cpbak`), sealBackup(b), { mode: 0o600 });
  }
  fs.writeFileSync(marker, new Date().toISOString());
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/(\d{4}-\d{2}-\d{2})/);
    if (m && m[1] < new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)) fs.rmSync(path.join(dir, f), { force: true });
  }
  return day;
}

export function listAutoBackups(ws: string) {
  const dir = path.join(dataDir(), 'backups');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.cpbak') && f.includes(ws.slice(0, 8))).sort().reverse().map((f) => ({ file: f, size: fs.statSync(path.join(dir, f)).size }));
}

export function readAutoBackup(file: string): Buffer {
  if (!/^cashpilot-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.cpbak$/.test(file)) throw new AppError('Nom de fichier invalide');
  return fs.readFileSync(path.join(dataDir(), 'backups', file));
}
