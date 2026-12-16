/** Importation de transactions depuis un fichier CSV ou Excel, avec prévisualisation et détection des doublons. */
import ExcelJS from 'exceljs';
import { Queryable } from '../db';
import { OP_TYPES } from '../optypes';
import { toCents } from '../money';
import { TxPayload, findDuplicates } from './transactions';

export const IMPORT_COLUMNS = ['date', 'type', 'montant', 'devise', 'beneficiaire', 'libelle', 'categorie', 'source', 'destination', 'mode_paiement', 'reference', 'projet', 'autorise_par', 'observations'];

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const ALIASES: Record<string, string> = {
  date: 'date', date_operation: 'date', type: 'type', type_operation: 'type', nature: 'type', montant: 'montant', amount: 'montant',
  devise: 'devise', monnaie: 'devise', currency: 'devise', beneficiaire: 'beneficiaire', provenance: 'beneficiaire', tiers: 'beneficiaire',
  libelle: 'libelle', motif: 'libelle', description: 'libelle', categorie: 'categorie', source: 'source', caisse: 'source', compte_source: 'source',
  destination: 'destination', compte_destinataire: 'destination', mode_paiement: 'mode_paiement', mode: 'mode_paiement', reference: 'reference',
  projet: 'projet', mission: 'projet', autorise_par: 'autorise_par', observations: 'observations', remarques: 'observations',
};

export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const firstLine = t.split(/\r?\n/)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cur = '', inQ = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inQ) {
      if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') inQ = false; else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export async function parseXlsx(buf: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.worksheets[0];
  const rows: string[][] = [];
  ws.eachRow((r) => {
    const vals: string[] = [];
    r.eachCell({ includeEmpty: true }, (c, col) => {
      let v: any = c.value;
      if (v instanceof Date) v = v.toISOString().slice(0, 16);
      else if (v && typeof v === 'object' && 'result' in v) v = v.result;
      else if (v && typeof v === 'object' && 'text' in v) v = v.text;
      vals[col - 1] = v === null || v === undefined ? '' : String(v);
    });
    rows.push(vals);
  });
  return rows;
}

function parseDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '12'}:${m[5] ?? '00'}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+(\d{1,2})[:h](\d{2}))?/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${(m[4] ?? '12').padStart(2, '0')}:${m[5] ?? '00'}`;
  }
  return null;
}

export interface ImportRow { line: number; payload: TxPayload | null; errors: string[]; duplicates: string[] }

export async function previewImport(q: Queryable, ws: string, rows: string[][]): Promise<ImportRow[]> {
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => ALIASES[norm(h)] ?? norm(h));
  const cash = (await q.query<any>('SELECT id, name, currency FROM cash_accounts WHERE workspace_id=$1 AND is_active', [ws])).rows;
  const banks = (await q.query<any>('SELECT id, bank_name, account_label, currency FROM bank_accounts WHERE workspace_id=$1 AND is_active', [ws])).rows;
  const cats = (await q.query<any>('SELECT id, name, parent_id FROM categories WHERE workspace_id=$1 AND is_active', [ws])).rows;
  const findAcc = (name: string, currency: string): { kind: 'cash' | 'bank'; id: string } | null => {
    const n = norm(name);
    if (!n) return null;
    const c = cash.find((x) => norm(x.name) === n) ?? cash.find((x) => norm(x.name).includes(n) && x.currency.trim() === currency);
    if (c) return { kind: 'cash', id: c.id };
    const b = banks.find((x) => norm(`${x.bank_name} ${x.account_label}`) === n) ?? banks.find((x) => norm(x.bank_name) === n && x.currency.trim() === currency) ?? banks.find((x) => norm(x.bank_name) === n);
    return b ? { kind: 'bank', id: b.id } : null;
  };
  const out: ImportRow[] = [];
  const seenInFile = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    const r: Record<string, string> = {};
    headers.forEach((h, j) => (r[h] = (rows[i][j] ?? '').trim()));
    const errors: string[] = [];
    const date = parseDate(r.date ?? '');
    if (!date) errors.push('Date invalide (JJ/MM/AAAA ou AAAA-MM-JJ)');
    const tn = norm(r.type ?? '');
    const t = OP_TYPES.find((x) => x.code === tn || norm(x.label) === tn) ?? OP_TYPES.find((x) => norm(x.label).startsWith(tn) && tn.length > 3);
    if (!t || t.effect === 'action') errors.push(`Type d'opération inconnu : « ${r.type ?? ''} »`);
    let amount: string | null = null;
    try { const c = toCents(r.montant ?? ''); if (c <= 0n) throw new Error(); amount = r.montant; } catch { errors.push(`Montant invalide : « ${r.montant ?? ''} »`); }
    const currency = (r.devise || 'USD').toUpperCase().replace('FC', 'CDF').replace('$', 'USD');
    let src = r.source ? findAcc(r.source, currency) : null;
    let dst = r.destination ? findAcc(r.destination, currency) : null;
    if (r.source && !src) errors.push(`Caisse/compte source introuvable : « ${r.source} »`);
    if (r.destination && !dst && t?.code !== 'depot_bancaire') errors.push(`Caisse/compte destinataire introuvable : « ${r.destination} »`);
    // Valeurs par défaut : caisse principale de la devise
    const defCash = cash.find((x) => x.currency.trim() === currency);
    if (t && ['expense', 'deposit', 'loan_out', 'shortage'].includes(t.effect) && !src && defCash) src = { kind: 'cash', id: defCash.id };
    if (t && ['receipt', 'loan_recovery', 'withdrawal', 'overage'].includes(t.effect) && !dst && defCash) dst = { kind: 'cash', id: defCash.id };
    const cat = r.categorie ? cats.find((c) => norm(c.name) === norm(r.categorie)) : null;
    if (r.categorie && !cat) errors.push(`Catégorie inconnue : « ${r.categorie} » (catégorie par défaut appliquée)`);
    if (t?.effect === 'loan_recovery') errors.push('Les recouvrements de prêts se saisissent depuis le module Prêts et créances');
    const payload: TxPayload | null = date && t && amount ? {
      op_date: date, op_type: t.code, amount, currency,
      beneficiary_name: r.beneficiaire || null, label: r.libelle || null,
      category_id: cat ? (cat.parent_id ?? cat.id) : null, subcategory_id: cat?.parent_id ? cat.id : null,
      source_kind: src?.kind ?? null, source_id: src?.id ?? null,
      dest_kind: dst?.kind ?? null, dest_id: dst?.id ?? null,
      third_party_bank: t.code === 'depot_bancaire' && !dst ? r.destination || null : null,
      payment_method: r.mode_paiement || null, reference: r.reference || null, project: r.projet || null,
      authorized_by: r.autorise_par || null, observations: r.observations || null,
    } : null;
    const duplicates: string[] = [];
    if (payload) {
      const dups = await findDuplicates(q, ws, { op_date: payload.op_date, op_type: payload.op_type, amount: toCents(payload.amount), currency, beneficiary_name: payload.beneficiary_name });
      duplicates.push(...dups.map((d) => d.number));
      const k = `${payload.op_date.slice(0, 10)}|${payload.op_type}|${toCents(payload.amount)}|${currency}|${(payload.beneficiary_name ?? '').toLowerCase()}`;
      if (seenInFile.has(k)) duplicates.push(`ligne ${seenInFile.get(k)}`);
      else seenInFile.set(k, i + 1);
    }
    out.push({ line: i + 1, payload, errors: errors.filter((e) => !e.includes('par défaut appliquée') || !payload ? true : true), duplicates });
  }
  return out;
}

export function importTemplateCsv(): string {
  return '﻿' + [
    IMPORT_COLUMNS.join(';'),
    '16/12/2026 09:00;Réception de fonds;8000;USD;Provenance;Première entrée;;;Caisse principale USD;Espèces;;;;',
    '16/12/2026 11:00;Abonnements;1500;USD;Musandji;Abonnement;Abonnements;Caisse principale USD;;Espèces;;;;',
    '16/12/2026 14:00;Dépôt bancaire;5000;USD;;Versement;;Caisse principale USD;Rawbank;Bordereau de versement;BV-001;;;',
  ].join('\r\n');
}
