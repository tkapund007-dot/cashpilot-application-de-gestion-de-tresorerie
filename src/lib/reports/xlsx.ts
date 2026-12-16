/** Export Excel (ExcelJS) : tableaux mis en forme et formules recalculables. */
import ExcelJS from 'exceljs';
import { Cents, fromCents } from '../money';
import { frDate } from '../dates';
import { ReportData, summaryRows } from './data';

const NAVY = 'FF16264D';
const n = (c: Cents) => Number(fromCents(c));

function head(ws: ExcelJS.Worksheet, row: number, values: string[]) {
  const r = ws.getRow(row);
  r.values = values;
  r.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    c.alignment = { vertical: 'middle', wrapText: true };
  });
  r.height = 20;
}

function titleBlock(ws: ExcelJS.Worksheet, d: ReportData, t: string, cols: number) {
  ws.mergeCells(1, 1, 1, cols);
  ws.getCell(1, 1).value = `${d.settings.header} — ${t}`;
  ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: NAVY } };
  ws.mergeCells(2, 1, 2, cols);
  ws.getCell(2, 1).value = `${d.period} — Devise : ${d.params.currency}${d.workspace.is_demo ? ' — DONNÉES DE DÉMONSTRATION' : ''}`;
  ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF64748B' } };
}

export async function renderXlsx(d: ReportData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CashPilot';
  wb.created = new Date();
  const fmt = `#,##0.00 "${d.params.currency}"`;
  const s = d.s;

  // --- Synthèse (avec formules) ---
  const sy = wb.addWorksheet('Synthèse', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true } });
  titleBlock(sy, d, d.title, 3);
  sy.columns = [{ width: 52 }, { width: 22 }, { width: 22 }];
  head(sy, 4, ['Rubrique', 'Montant', d.prev ? 'Période précédente' : '']);
  const lines: [string, number | { formula: string }, number | null][] = [];
  const base = 5;
  // Lignes fixes pour pouvoir écrire les formules
  const L = {
    opening: base, ext: base + 1, rec: base + 2, tin: base + 3, totIn: base + 4, res: base + 5,
    dep: base + 6, exp: base + 7, loan: base + 8, other: base + 9, tout: base + 10, short: base + 11, over: base + 12, reg: base + 13, close: base + 14, check: base + 15,
  };
  const p = d.prev;
  lines.push(["Solde d'ouverture", n(s.opening), p ? n(p.opening) : null]);
  lines.push(['Entrées externes', n(s.entrees_externes), p ? n(p.entrees_externes) : null]);
  lines.push(['Recouvrements de créances', n(s.recouvrements), p ? n(p.recouvrements) : null]);
  lines.push(['Retraits bancaires et transferts entrants', n(s.retraits_bancaires + s.transferts_entrants), p ? n(p.retraits_bancaires + p.transferts_entrants) : null]);
  lines.push(['Total des entrées', { formula: `SUM(B${L.ext}:B${L.tin})` }, null]);
  lines.push(['TOTAL DES RESSOURCES', { formula: `B${L.opening}+B${L.totIn}` }, null]);
  lines.push(['Dépôts bancaires', n(s.depots_bancaires), p ? n(p.depots_bancaires) : null]);
  lines.push(['Dépenses effectives', n(s.depenses_effectives), p ? n(p.depenses_effectives) : null]);
  lines.push(['Prêts accordés (créances)', n(s.prets_accordes), p ? n(p.prets_accordes) : null]);
  lines.push(['Autres décaissements', { formula: `B${L.exp}+B${L.loan}` }, null]);
  lines.push(['Transferts sortants', n(s.transferts_sortants), p ? n(p.transferts_sortants) : null]);
  lines.push(['Manquants de caisse', n(s.manquants), p ? n(p.manquants) : null]);
  lines.push(['Excédents de caisse', n(s.excedents), p ? n(p.excedents) : null]);
  lines.push(['Régularisations (net)', n(s.regularisations), p ? n(p.regularisations) : null]);
  lines.push(['SOLDE FINAL DISPONIBLE (espèces)', { formula: `B${L.res}-B${L.dep}-B${L.other}-B${L.tout}-B${L.short}+B${L.over}+B${L.reg}` }, p ? n(p.closing) : null]);
  lines.push(['Contrôle (solde calculé par l’application)', n(s.closing), null]);
  lines.forEach((l, i) => {
    const r = sy.getRow(base + i);
    r.getCell(1).value = l[0];
    r.getCell(2).value = l[1] as any;
    r.getCell(2).numFmt = fmt;
    if (l[2] !== null) { r.getCell(3).value = l[2]; r.getCell(3).numFmt = fmt; }
    if (/TOTAL|SOLDE FINAL|Total|Autres déc/.test(l[0])) r.font = { bold: true };
  });
  if (p) {
    for (const [row, f] of [[L.totIn, `SUM(C${L.ext}:C${L.tin})`], [L.res, `C${L.opening}+C${L.totIn}`], [L.other, `C${L.exp}+C${L.loan}`]] as const) {
      sy.getCell(`C${row}`).value = { formula: f } as any;
      sy.getCell(`C${row}`).numFmt = fmt;
    }
  }
  const eq = L.check + 2;
  sy.getCell(`A${eq}`).value = 'Égalité ressources = emplois + solde final';
  sy.getCell(`B${eq}`).value = { formula: `IF(ROUND(B${L.res}+B${L.over}+B${L.reg}-(B${L.dep}+B${L.other}+B${L.tout}+B${L.short}+B${L.close}),2)=0,"VÉRIFIÉE","NON VÉRIFIÉE")` } as any;
  sy.getCell(`A${eq}`).font = { bold: true };
  sy.getCell(`B${eq}`).font = { bold: true, color: { argb: 'FF059669' } };
  let r0 = eq + 2;
  sy.getCell(`A${r0}`).value = 'Observations';
  sy.getCell(`A${r0}`).font = { bold: true, color: { argb: NAVY } };
  for (const o of [...d.autoObservations, ...(d.params.observations ? [d.params.observations] : [])]) {
    r0++;
    sy.mergeCells(r0, 1, r0, 3);
    sy.getCell(`A${r0}`).value = `• ${o}`;
    sy.getCell(`A${r0}`).alignment = { wrapText: true };
    sy.getRow(r0).height = 30;
  }

  // --- Journal (solde progressif en formule) ---
  const jr = wb.addWorksheet('Journal');
  titleBlock(jr, d, 'Journal chronologique', 9);
  jr.columns = [{ width: 6 }, { width: 17 }, { width: 18 }, { width: 22 }, { width: 38 }, { width: 24 }, { width: 16 }, { width: 16 }, { width: 18 }];
  head(jr, 4, ['N°', 'Date', 'Numéro', 'Type', 'Libellé', 'Bénéficiaire', 'Entrées', 'Sorties', 'Solde progressif']);
  jr.getRow(5).values = ['', '', '', '', "Solde d'ouverture", '', null as any, null as any, n(s.opening)];
  jr.getRow(5).font = { bold: true };
  jr.getCell('I5').numFmt = fmt;
  d.journal.forEach((j, i) => {
    const r = 6 + i;
    jr.getRow(r).values = [j.n, frDate(j.date, true), j.number, j.type, j.label, j.beneficiary, j.in ? n(j.in) : null as any, j.out ? n(j.out) : null as any, { formula: `I${r - 1}+N(G${r})-N(H${r})` } as any];
    ['G', 'H', 'I'].forEach((c) => (jr.getCell(`${c}${r}`).numFmt = fmt));
    jr.getCell(`G${r}`).font = { color: { argb: 'FF059669' } };
    jr.getCell(`H${r}`).font = { color: { argb: 'FFDC2626' } };
  });
  const last = 5 + d.journal.length;
  const tr = last + 1;
  jr.getRow(tr).values = ['', '', '', '', 'TOTAUX', '', { formula: `SUM(G6:G${last})` } as any, { formula: `SUM(H6:H${last})` } as any, { formula: `I5+G${tr}-H${tr}` } as any];
  jr.getRow(tr).font = { bold: true };
  ['G', 'H', 'I'].forEach((c) => (jr.getCell(`${c}${tr}`).numFmt = fmt));
  jr.autoFilter = { from: 'A4', to: `I${last}` };
  jr.views = [{ state: 'frozen', ySplit: 4 }];

  // --- Dépôts ---
  const dp = wb.addWorksheet('Dépôts bancaires');
  titleBlock(dp, d, 'Dépôts bancaires', 6);
  dp.columns = [{ width: 14 }, { width: 18 }, { width: 24 }, { width: 22 }, { width: 18 }, { width: 12 }];
  head(dp, 4, ['Date', 'Numéro', 'Banque', 'Référence', 'Montant', 'Confirmé']);
  d.deposits.forEach((x, i) => {
    dp.getRow(5 + i).values = [frDate(x.date), x.number, x.bank, x.reference, n(x.amount), x.confirmed ? 'Oui' : 'Non'];
    dp.getCell(`E${5 + i}`).numFmt = fmt;
  });
  const dl = 5 + d.deposits.length;
  dp.getRow(dl).values = ['', '', 'TOTAL', '', { formula: d.deposits.length ? `SUM(E5:E${dl - 1})` : '0' } as any, ''];
  dp.getRow(dl).font = { bold: true };
  dp.getCell(`E${dl}`).numFmt = fmt;

  // --- Catégories ---
  const ct = wb.addWorksheet('Dépenses par catégorie');
  titleBlock(ct, d, 'Dépenses effectives par catégorie', 3);
  ct.columns = [{ width: 36 }, { width: 20 }, { width: 12 }];
  head(ct, 4, ['Catégorie', 'Montant', '%']);
  const cl = 5 + d.categories.length;
  d.categories.forEach((c, i) => {
    const r = 5 + i;
    ct.getRow(r).values = [c.name, n(c.amount), { formula: `IF($B$${cl}=0,0,B${r}/$B$${cl})` } as any];
    ct.getCell(`B${r}`).numFmt = fmt;
    ct.getCell(`C${r}`).numFmt = '0.00%';
  });
  ct.getRow(cl).values = ['TOTAL', { formula: d.categories.length ? `SUM(B5:B${cl - 1})` : '0' } as any, 1];
  ct.getRow(cl).font = { bold: true };
  ct.getCell(`B${cl}`).numFmt = fmt;
  ct.getCell(`C${cl}`).numFmt = '0.00%';

  // --- Créances ---
  const lo = wb.addWorksheet('Prêts et créances');
  titleBlock(lo, d, 'Prêts et créances', 7);
  lo.columns = [{ width: 26 }, { width: 13 }, { width: 13 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 22 }];
  head(lo, 4, ['Débiteur', 'Date', 'Échéance', 'Accordé', 'Remboursé', 'Restant dû', 'Statut']);
  d.loans.forEach((l, i) => {
    const r = 5 + i;
    lo.getRow(r).values = [l.debtor, frDate(l.date), frDate(l.due), n(l.principal), n(l.repaid), { formula: `D${r}-E${r}` } as any, l.status];
    ['D', 'E', 'F'].forEach((c) => (lo.getCell(`${c}${r}`).numFmt = fmt));
  });
  const ll = 5 + d.loans.length;
  lo.getRow(ll).values = ['TOTAL', '', '', { formula: d.loans.length ? `SUM(D5:D${ll - 1})` : '0' } as any, { formula: d.loans.length ? `SUM(E5:E${ll - 1})` : '0' } as any, { formula: `D${ll}-E${ll}` } as any, ''];
  lo.getRow(ll).font = { bold: true };
  ['D', 'E', 'F'].forEach((c) => (lo.getCell(`${c}${ll}`).numFmt = fmt));

  // --- Non justifiées ---
  const nj = wb.addWorksheet('Non justifiées');
  titleBlock(nj, d, 'Opérations non justifiées', 5);
  nj.columns = [{ width: 18 }, { width: 13 }, { width: 40 }, { width: 18 }, { width: 24 }];
  head(nj, 4, ['Numéro', 'Date', 'Libellé', 'Montant', 'Statut']);
  d.unjustified.forEach((u, i) => {
    nj.getRow(5 + i).values = [u.number, frDate(u.date), u.label, n(u.amount), u.status];
    nj.getCell(`D${5 + i}`).numFmt = fmt;
  });

  // --- Rapprochement ---
  const rc = wb.addWorksheet('Rapprochement');
  titleBlock(rc, d, 'Rapprochement de caisse', 7);
  rc.columns = [{ width: 13 }, { width: 24 }, { width: 18 }, { width: 18 }, { width: 16 }, { width: 28 }, { width: 16 }];
  head(rc, 4, ['Date', 'Caisse', 'Théorique', 'Physique', 'Écart', 'Traitement', 'Statut']);
  d.closures.forEach((c, i) => {
    const r = 5 + i;
    rc.getRow(r).values = [frDate(c.date), c.account, Number(c.theoretical), Number(c.physical), { formula: `D${r}-C${r}` } as any, c.treatment, c.status];
    ['C', 'D', 'E'].forEach((x) => (rc.getCell(`${x}${r}`).numFmt = fmt));
  });

  if (d.consolidated?.length) {
    const co = wb.addWorksheet('Consolidation');
    titleBlock(co, d, `Consolidation en ${d.referenceCurrency}`, 5);
    co.columns = [{ width: 10 }, { width: 20 }, { width: 30 }, { width: 14 }, { width: 22 }];
    head(co, 4, ['Devise', 'Solde final', 'Taux utilisé', 'Date du taux', `Contre-valeur ${d.referenceCurrency}`]);
    d.consolidated.forEach((c, i) => {
      co.getRow(5 + i).values = [c.currency, n(c.closing), c.rate ?? 'Taux manquant', c.rateDate ? frDate(c.rateDate) : '', c.converted !== null ? n(c.converted) : null as any];
    });
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

export { summaryRows };
