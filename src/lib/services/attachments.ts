import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { Queryable, dataDir } from '../db';
import { uuid, sha256, encryptBuffer, decryptBuffer } from '../security';
import { AppError, Ctx, audit, requirePerm } from './core';
import { rowDate } from './transactions';
import { frDate } from '../dates';
import { opLabel, JUSTIF_LABELS } from '../optypes';

const MAX_SIZE = 15 * 1024 * 1024;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf', 'image/gif'];
export const DOC_TYPES: Record<string, string> = {
  photo: 'Photographie',
  facture: 'Facture',
  recu: 'Reçu',
  bordereau: 'Bordereau bancaire',
  capture: "Capture d'écran",
  pdf: 'Fichier PDF',
  decharge: 'Décharge',
  releve: 'Relevé bancaire',
  autre: 'Autre',
};

function storagePath(key: string) {
  return path.join(dataDir(), 'attachments', key);
}

export async function saveAttachment(q: Queryable, ctx: Ctx, file: { name: string; type: string; data: Buffer }, link: { transaction_id?: string | null; loan_id?: string | null; doc_type?: string }) {
  requirePerm(ctx, 'write');
  if (file.data.length === 0) throw new AppError('Fichier vide');
  if (file.data.length > MAX_SIZE) throw new AppError('Fichier trop volumineux (15 Mo maximum)');
  if (!ALLOWED.includes(file.type)) throw new AppError('Format non accepté : images (JPEG, PNG, WebP, HEIC) ou PDF uniquement');
  if (!link.transaction_id && !link.loan_id) throw new AppError('Le justificatif doit être rattaché à une opération ou à un prêt');
  if (link.transaction_id) {
    const t = await q.query('SELECT id FROM transactions WHERE id=$1 AND workspace_id=$2', [link.transaction_id, ctx.workspaceId]);
    if (!t.rows[0]) throw new AppError('Opération introuvable', 404);
  }
  if (link.loan_id) {
    const l = await q.query('SELECT id FROM loans WHERE id=$1 AND workspace_id=$2', [link.loan_id, ctx.workspaceId]);
    if (!l.rows[0]) throw new AppError('Prêt introuvable', 404);
  }
  const id = uuid();
  const key = `${ctx.workspaceId}/${id}.bin`;
  const enc = encryptBuffer(file.data);
  fs.mkdirSync(path.dirname(storagePath(key)), { recursive: true });
  fs.writeFileSync(storagePath(key), enc.data, { mode: 0o600 });
  const docType = DOC_TYPES[link.doc_type ?? ''] ? link.doc_type! : file.type === 'application/pdf' ? 'pdf' : 'photo';
  const safeName = file.name.replace(/[^\w.\- àâäéèêëïîôöùûüçÀÂÉÈÊÔÙÇ]/g, '_').slice(0, 120) || 'justificatif';
  await q.query(
    `INSERT INTO attachments (id, workspace_id, transaction_id, loan_id, doc_type, filename, mime, size_bytes, sha256, storage_key, iv, auth_tag, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id, ctx.workspaceId, link.transaction_id ?? null, link.loan_id ?? null, docType, safeName, file.type, file.data.length, sha256(file.data), key, enc.iv, enc.tag, ctx.userId],
  );
  if (link.transaction_id) {
    const canValidate = ctx.perms.includes('validate');
    await q.query(`UPDATE transactions SET justification_status=$3 WHERE id=$1 AND workspace_id=$2 AND justification_status IN ('non_justifie','en_attente','partiel')`, [link.transaction_id, ctx.workspaceId, canValidate ? 'justifie' : 'en_attente']);
  }
  await audit(q, ctx, 'justificatif', id, 'ajout', undefined, { filename: safeName, doc_type: docType, transaction_id: link.transaction_id, loan_id: link.loan_id, sha256: sha256(file.data) }, null);
  return { id };
}

export async function readAttachment(q: Queryable, ctx: Ctx, id: string) {
  requirePerm(ctx, 'read');
  const a = (await q.query<any>('SELECT * FROM attachments WHERE id=$1 AND workspace_id=$2', [id, ctx.workspaceId])).rows[0];
  if (!a) throw new AppError('Justificatif introuvable', 404);
  const data = decryptBuffer(fs.readFileSync(storagePath(a.storage_key)), a.iv, a.auth_tag);
  if (sha256(data) !== a.sha256) throw new AppError('Intégrité du fichier compromise', 500);
  return { meta: a, data };
}

export async function archiveAttachment(q: Queryable, ctx: Ctx, id: string, reason: string) {
  requirePerm(ctx, 'write');
  if (!reason || reason.trim().length < 3) throw new AppError("Le motif de l'archivage est obligatoire");
  const a = (await q.query<any>('SELECT * FROM attachments WHERE id=$1 AND workspace_id=$2', [id, ctx.workspaceId])).rows[0];
  if (!a) throw new AppError('Justificatif introuvable', 404);
  await q.query('UPDATE attachments SET is_archived=true WHERE id=$1', [id]);
  await audit(q, ctx, 'justificatif', id, 'archivage', { is_archived: false }, { is_archived: true }, reason);
}

export async function listAttachments(q: Queryable, ws: string, f: { from?: string; to?: string; transaction_id?: string; loan_id?: string; archived?: boolean } = {}) {
  const r = await q.query<any>(
    `SELECT a.id, a.transaction_id, a.loan_id, a.doc_type, a.filename, a.mime, a.size_bytes, a.created_at, a.is_archived,
       t.number, t.op_date, t.label, t.op_type, t.amount, t.currency, t.justification_status, COALESCE(pc.name, c.name) AS category,
       l.debtor_name, u.full_name AS uploaded_by_name
     FROM attachments a LEFT JOIN transactions t ON t.id=a.transaction_id
     LEFT JOIN categories c ON c.id=t.category_id LEFT JOIN categories pc ON pc.id=c.parent_id
     LEFT JOIN loans l ON l.id=a.loan_id LEFT JOIN users u ON u.id=a.uploaded_by
     WHERE a.workspace_id=$1 AND a.is_archived=$2
       AND ($3::uuid IS NULL OR a.transaction_id=$3::uuid) AND ($4::uuid IS NULL OR a.loan_id=$4::uuid)
       AND ($5::date IS NULL OR COALESCE(t.op_date, a.created_at::timestamp) >= $5::date)
       AND ($6::date IS NULL OR COALESCE(t.op_date, a.created_at::timestamp) < ($6::date + 1))
     ORDER BY COALESCE(t.op_date, a.created_at::timestamp) DESC`,
    [ws, !!f.archived, f.transaction_id ?? null, f.loan_id ?? null, f.from ?? null, f.to ?? null],
  );
  return r.rows.map((x) => ({ ...x, op_date: x.op_date ? rowDate(x.op_date) : null, currency: x.currency?.trim() }));
}

/** Dossier de justificatifs (ZIP) classé par date / catégorie / numéro d'opération, avec index CSV. */
export async function exportAttachmentsZip(q: Queryable, ctx: Ctx, from: string, to: string): Promise<Buffer> {
  requirePerm(ctx, 'export');
  const list = await listAttachments(q, ctx.workspaceId, { from, to });
  const zip = new JSZip();
  const lines = ['Numéro;Date;Type;Libellé;Montant;Devise;Catégorie;Statut justification;Type de pièce;Fichier'];
  for (const a of list) {
    const { data } = await readAttachment(q, ctx, a.id);
    const day = a.op_date ? a.op_date.slice(0, 10) : String(a.created_at).slice(0, 10);
    const folder = `${day.slice(0, 7)}/${(a.category || (a.debtor_name ? 'Prets' : 'Sans categorie')).replace(/[\\/:*?"<>|]/g, '_')}`;
    const fname = `${a.number ?? 'PRET'}_${a.filename}`;
    zip.file(`${folder}/${fname}`, data);
    lines.push([a.number ?? '', frDate(day), a.op_type ? opLabel(a.op_type) : 'Prêt', (a.label ?? a.debtor_name ?? '').replace(/;/g, ','), a.amount ?? '', a.currency ?? '', a.category ?? '', JUSTIF_LABELS[a.justification_status] ?? '', DOC_TYPES[a.doc_type] ?? a.doc_type, `${folder}/${fname}`].join(';'));
  }
  // Opérations sans pièce
  const nj = await q.query<any>(`SELECT number, op_date, label, amount, currency, justification_status FROM transactions WHERE workspace_id=$1 AND status='valide' AND op_date >= $2::date AND op_date < ($3::date + 1) AND justification_status<>'justifie' ORDER BY op_date`, [ctx.workspaceId, from, to]);
  const nlines = ['Numéro;Date;Libellé;Montant;Devise;Statut', ...nj.rows.map((t) => [t.number, frDate(rowDate(t.op_date)), t.label.replace(/;/g, ','), t.amount, t.currency.trim(), JUSTIF_LABELS[t.justification_status]].join(';'))];
  zip.file('INDEX_justificatifs.csv', '﻿' + lines.join('\r\n'));
  zip.file('OPERATIONS_non_justifiees.csv', '﻿' + nlines.join('\r\n'));
  await audit(q, ctx, 'justificatif', null, 'export_dossier', undefined, { from, to, fichiers: list.length }, null);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
