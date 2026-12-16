/** Export Word modifiable (bibliothèque docx). */
import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, ShadingType, BorderStyle, Footer, PageNumber, ImageRun,
} from 'docx';
import { Cents, formatMoney } from '../money';
import { frDate, frLongDate } from '../dates';
import { ReportData, summaryRows, variation } from './data';

const NAVY = '16264D';

function p(text: string, opts: { bold?: boolean; size?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; color?: string; italics?: boolean; bullet?: boolean } = {}) {
  return new Paragraph({
    alignment: opts.align,
    bullet: opts.bullet ? { level: 0 } : undefined,
    spacing: { after: 80 },
    children: [new TextRun({ text, bold: opts.bold, size: opts.size ?? 20, color: opts.color, italics: opts.italics, font: 'Calibri' })],
  });
}

function h(text: string) {
  return new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 100 }, children: [new TextRun({ text, bold: true, color: NAVY, size: 24, font: 'Calibri' })] });
}

function table(headers: string[], rows: string[][], widths: number[], boldRows: number[] = [], rightCols: number[] = []) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (t: string, i: number, header = false, bold = false) =>
    new TableCell({
      width: { size: Math.round((widths[i] / total) * 100), type: WidthType.PERCENTAGE },
      shading: header ? { type: ShadingType.CLEAR, fill: NAVY, color: 'auto' } : bold ? { type: ShadingType.CLEAR, fill: 'E2E8F0', color: 'auto' } : undefined,
      children: [new Paragraph({ alignment: rightCols.includes(i) && !header ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text: t, bold: header || bold, color: header ? 'FFFFFF' : undefined, size: 17, font: 'Calibri' })] })],
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: { style: BorderStyle.SINGLE, size: 2, color: 'CBD5E1' }, bottom: { style: BorderStyle.SINGLE, size: 2, color: 'CBD5E1' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' }, insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
    rows: [new TableRow({ tableHeader: true, children: headers.map((t, i) => cell(t, i, true)) }), ...rows.map((r, ri) => new TableRow({ children: r.map((t, i) => cell(t, i, false, boldRows.includes(ri))) }))],
  });
}

export async function renderDocx(d: ReportData): Promise<Buffer> {
  const cur = d.params.currency;
  const f = (x: Cents) => formatMoney(x, cur);
  const s = d.s;
  const body: (Paragraph | Table)[] = [];
  const r = d.settings;
  if (r.logo_data_url && /^data:image\/(png|jpe?g);base64,/.test(r.logo_data_url)) {
    try {
      body.push(new Paragraph({ children: [new ImageRun({ type: r.logo_data_url.includes('png') ? 'png' : 'jpg', data: Buffer.from(r.logo_data_url.split(',')[1], 'base64'), transformation: { width: 60, height: 60 } })] }));
    } catch { /* ignoré */ }
  }
  body.push(p(r.header, { bold: true, size: 26, color: NAVY }));
  if (r.organisation) body.push(p(r.organisation, { color: '64748B' }));

  if (d.params.type === 'hierarchie') {
    body.push(p(`Kinshasa, le ${frLongDate(d.generatedAt)}`, { align: AlignmentType.RIGHT }));
    body.push(p(`À l'attention de ${r.recipient}`, { align: AlignmentType.RIGHT, bold: true }));
    body.push(p('NOTE FINANCIÈRE', { bold: true, size: 30, align: AlignmentType.CENTER, color: NAVY }));
    body.push(p(`${d.period} — Devise : ${cur}`, { align: AlignmentType.CENTER, color: '64748B' }));
    if (d.workspace.is_demo) body.push(p('DONNÉES DE DÉMONSTRATION', { align: AlignmentType.CENTER, color: 'EA580C', bold: true }));
    body.push(new Paragraph({ spacing: { before: 200, after: 120 }, children: [new TextRun({ text: 'Objet : ', bold: true, font: 'Calibri' }), new TextRun({ text: d.params.object || `Situation financière — ${d.period.toLowerCase()}`, font: 'Calibri' })] }));
    body.push(h('I. Présentation succincte'));
    body.push(p("J'ai l'honneur de porter à votre connaissance la situation des fonds placés sous ma gestion pour la période indiquée en objet. Les montants ci-après sont établis exclusivement à partir des opérations enregistrées et validées dans l'application CashPilot.", { align: AlignmentType.JUSTIFIED }));
    body.push(h('II. Situation des ressources'));
    body.push(table(['Rubrique', 'Montant'], [["Solde d'ouverture", f(s.opening)], ['Entrées de la période', f(s.total_entrees)], ['Total des ressources', f(s.fonds_a_gerer)]], [70, 30], [2], [1]));
    body.push(h('III. Affectation des fonds'));
    body.push(table(['Emploi', 'Montant'], [['Dépôts bancaires', f(s.depots_bancaires)], ['Dépenses effectives', f(s.depenses_effectives)], ['Prêts accordés (créances à recouvrer)', f(s.prets_accordes)], ...(s.transferts_sortants ? [['Transferts sortants', f(s.transferts_sortants)]] : []), ['Manquants de caisse', f(s.manquants)], ...(s.excedents ? [['Excédents de caisse', f(s.excedents)]] : [])], [70, 30], [], [1]));
    body.push(h('IV. Disponibilités restantes'));
    body.push(p(`Le solde disponible en espèces s'établit à ${f(s.closing)}.${d.physical.declared !== null ? ` Le dernier comptage physique (${frDate(d.physical.date)}) fait ressortir ${f(d.physical.declared)}.` : ''} Les avoirs bancaires théoriques suivis s'élèvent à ${f(d.bankTheoretical)} (sous réserve de rapprochement avec les relevés bancaires).${d.receivables > 0n ? ` Les créances restant à recouvrer s'élèvent à ${f(d.receivables)}.` : ''}`, { align: AlignmentType.JUSTIFIED }));
    body.push(h("V. Points d'attention"));
    (d.attention.length ? d.attention : ["Aucun point d'attention particulier n'est relevé sur la période."]).forEach((a) => body.push(p(a, { bullet: true })));
    body.push(h('VI. Opérations à régulariser'));
    (d.toRegularize.length ? d.toRegularize : ['Aucune opération en attente de régularisation.']).forEach((a) => body.push(p(a, { bullet: true })));
    if (d.params.observations) { body.push(h('Observations')); body.push(p(d.params.observations)); }
    body.push(h('VII. Conclusion'));
    body.push(p(d.params.conclusion || 'La situation présentée est conforme aux écritures enregistrées. Je reste à votre disposition pour toute précision ou pièce justificative complémentaire.', { align: AlignmentType.JUSTIFIED }));
    body.push(p("Je vous prie d'agréer, Monsieur le Directeur, l'expression de ma haute considération.", { align: AlignmentType.JUSTIFIED }));
  } else {
    body.push(p(d.title.toUpperCase(), { bold: true, size: 32, align: AlignmentType.CENTER, color: NAVY }));
    body.push(p(`${d.period} — Devise : ${cur}`, { align: AlignmentType.CENTER, color: '64748B' }));
    if (d.workspace.is_demo) body.push(p('DONNÉES DE DÉMONSTRATION', { align: AlignmentType.CENTER, color: 'EA580C', bold: true }));
    body.push(h('Tableau récapitulatif'));
    const rows = summaryRows(d);
    body.push(table(
      d.prev ? ['Rubrique', 'Période', 'Période précédente', 'Variation'] : ['Rubrique', 'Montant'],
      rows.map((x) => (d.prev ? [x.label, f(x.value), x.prev !== undefined ? f(x.prev) : '', variation(x.value, x.prev)] : [x.label, f(x.value)])),
      d.prev ? [46, 20, 20, 14] : [70, 30], rows.map((x, i) => (x.bold ? i : -1)).filter((i) => i >= 0), [1, 2, 3]));
    body.push(h('Répartition des fonds'));
    body.push(table(['Emploi', 'Montant', '%'], d.allocation.map((a) => [a.name, formatMoney(BigInt(Math.round(a.value * 100)), cur), `${String(a.pct).replace('.', ',')} %`]), [60, 25, 15], [], [1, 2]));
    if (d.params.type !== 'synthetique') {
      body.push(h('Journal chronologique des transactions'));
      body.push(table(['N°', 'Date', 'Libellé', 'Bénéficiaire', 'Entrées', 'Sorties', 'Solde'],
        [['', '', "Solde d'ouverture", '', '', '', f(s.opening)], ...d.journal.map((j) => [String(j.n), frDate(j.date, true), `${j.number} — ${j.label}`, j.beneficiary, j.in ? formatMoney(j.in, '') : '', j.out ? formatMoney(j.out, '') : '', formatMoney(j.balance, '')])],
        [5, 12, 30, 17, 12, 12, 13], [0], [4, 5, 6]));
      body.push(h('Situation des dépôts bancaires'));
      body.push(d.deposits.length ? table(['Date', 'N°', 'Banque', 'Montant', 'Confirmé'], [...d.deposits.map((x) => [frDate(x.date), x.number, x.bank, f(x.amount), x.confirmed ? 'Oui' : 'Non']), ['', '', 'Total', f(s.depots_bancaires), '']], [14, 20, 30, 22, 14], [d.deposits.length], [3]) : p('Aucun dépôt bancaire sur la période.', { italics: true }));
      body.push(h('Répartition des dépenses par catégorie'));
      body.push(d.categories.length ? table(['Catégorie', 'Montant', '%'], [...d.categories.map((c) => [c.name, f(c.amount), `${String(c.pct).replace('.', ',')} %`]), ['Total', f(s.depenses_effectives), '100 %']], [60, 25, 15], [d.categories.length], [1, 2]) : p('Aucune dépense effective.', { italics: true }));
      body.push(h('Situation des prêts et créances'));
      body.push(d.loans.length ? table(['Débiteur', 'Date', 'Échéance', 'Accordé', 'Remboursé', 'Restant dû', 'Statut'], d.loans.map((l) => [l.debtor, frDate(l.date), frDate(l.due), formatMoney(l.principal, ''), formatMoney(l.repaid, ''), formatMoney(l.remaining, ''), l.status]), [20, 11, 11, 15, 15, 15, 13], [], [3, 4, 5]) : p('Aucun prêt.', { italics: true }));
      body.push(h('État des opérations non justifiées'));
      body.push(d.unjustified.length ? table(['N°', 'Date', 'Libellé', 'Montant', 'Statut'], d.unjustified.map((u) => [u.number, frDate(u.date), u.label, f(u.amount), u.status]), [18, 12, 38, 16, 16], [], [3]) : p('Toutes les opérations sont justifiées.', { italics: true }));
      body.push(h('Rapprochement de caisse'));
      body.push(d.closures.length ? table(['Date', 'Caisse', 'Théorique', 'Physique', 'Écart', 'Traitement'], d.closures.map((c) => [frDate(c.date), c.account, formatMoney(c.theoretical, ''), formatMoney(c.physical, ''), formatMoney(c.gap, '', { sign: true }), `${c.treatment} — ${c.status}`]), [12, 22, 16, 16, 12, 22], [], [2, 3, 4]) : p('Aucune clôture sur la période.', { italics: true }));
      if (d.consolidated?.length) {
        body.push(h(`Situation consolidée (${d.referenceCurrency})`));
        body.push(table(['Devise', 'Solde final', 'Taux utilisé', 'Contre-valeur'], d.consolidated.map((c) => [c.currency, formatMoney(c.closing, c.currency), c.rate ? `${c.rate} (${frDate(c.rateDate)})` : 'Taux manquant', c.converted !== null ? formatMoney(c.converted, d.referenceCurrency) : '—']), [14, 28, 30, 28], [], [1, 3]));
      }
    }
    body.push(h('Observations'));
    d.autoObservations.forEach((o) => body.push(p(o, { bullet: true })));
    if (d.params.observations) body.push(p(d.params.observations, { bullet: true }));
    if (d.attention.length && d.params.type !== 'synthetique') {
      body.push(h("Points d'attention"));
      d.attention.forEach((a) => body.push(p(a, { bullet: true })));
    }
    if (d.params.conclusion) { body.push(h('Conclusion')); body.push(p(d.params.conclusion)); }
  }
  body.push(new Paragraph({ spacing: { before: 400 }, alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `Fait le ${frLongDate(d.generatedAt)}`, font: 'Calibri', size: 20 })] }));
  body.push(p(r.signature_label, { bold: true, align: AlignmentType.RIGHT }));
  body.push(new Paragraph({ spacing: { before: 700 }, alignment: AlignmentType.RIGHT, children: [new TextRun({ text: r.author || '……………………………', font: 'Calibri', size: 20 })] }));
  if (r.author_title) body.push(p(r.author_title, { align: AlignmentType.RIGHT, color: '64748B', size: 18 }));

  const doc = new Document({
    creator: 'CashPilot',
    title: `${d.title} — ${d.period}`,
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${r.footer} — Page `, size: 15, color: '64748B' }), new TextRun({ children: [PageNumber.CURRENT], size: 15, color: '64748B' })] })] }) },
      children: body,
    }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}
