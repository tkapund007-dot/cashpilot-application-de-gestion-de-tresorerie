/**
 * Export PDF A4 multipage (pdfkit) : en-tête personnalisable, tableaux paginés,
 * graphiques vectoriels intégrés et bloc de signature.
 */
import PDFDocument from 'pdfkit';
import { Cents, formatMoney } from '../money';
import { frDate, frLongDate } from '../dates';
import { ReportData, summaryRows, variation } from './data';

const NAVY = '#16264d';
const GOLD = '#c9a14a';
const GREEN = '#059669';
const RED = '#dc2626';
const ORANGE = '#ea580c';
const GREY = '#64748b';
const LIGHT = '#f1f5f9';
const PALETTE = ['#16264d', '#c9a14a', '#059669', '#dc2626', '#ea580c', '#5371b2', '#7c3aed', '#0891b2', '#a16207', '#be185d', '#475569', '#65a30d'];

type Doc = PDFKit.PDFDocument;
const M = 42; // marge
const W = 595.28 - 2 * M;

function sanitize(s: string): string {
  // Polices standard PDF (WinAnsi) : retirer les caractères non supportés
  return (s ?? '').replace(/[  ]/g, ' ').replace(/[’]/g, "'").replace(/[«»]/g, '"').replace(/[^\x09\x0a\x0d\x20-\x7e -ÿ€–—•…œŒ]/g, '');
}

function ensure(doc: Doc, h: number) {
  if (doc.y + h > doc.page.height - M - 30) doc.addPage();
}

function header(doc: Doc, d: ReportData) {
  const r = d.settings;
  let x = M;
  if (r.logo_data_url && /^data:image\/(png|jpe?g);base64,/.test(r.logo_data_url)) {
    try {
      doc.image(Buffer.from(r.logo_data_url.split(',')[1], 'base64'), M, M - 6, { fit: [48, 48] });
      x = M + 58;
    } catch { /* logo invalide ignoré */ }
  }
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(13).text(sanitize(r.header), x, M - 2, { width: W - (x - M) });
  if (r.organisation) doc.font('Helvetica').fontSize(9).fillColor(GREY).text(sanitize(r.organisation), x, doc.y, { width: W - (x - M) });
  doc.moveTo(M, M + 50).lineTo(M + W, M + 50).lineWidth(2).strokeColor(GOLD).stroke();
  doc.y = M + 60;
  doc.x = M;
}

function title(doc: Doc, d: ReportData) {
  doc.font('Helvetica-Bold').fontSize(17).fillColor(NAVY).text(sanitize(d.title.toUpperCase()), M, doc.y, { width: W, align: 'center' });
  doc.font('Helvetica').fontSize(10).fillColor(GREY).text(sanitize(`${d.period} — Devise : ${d.params.currency}`), { width: W, align: 'center' });
  if (d.workspace.is_demo) doc.font('Helvetica-Bold').fontSize(9).fillColor(ORANGE).text('DONNÉES DE DÉMONSTRATION — SANS VALEUR COMPTABLE', { width: W, align: 'center' });
  doc.moveDown(0.8);
}

function section(doc: Doc, t: string) {
  ensure(doc, 90);
  doc.moveDown(0.4);
  const y = doc.y;
  doc.rect(M, y, 4, 14).fill(GOLD);
  doc.font('Helvetica-Bold').fontSize(11.5).fillColor(NAVY).text(sanitize(t), M + 10, y + 1, { width: W - 10 });
  doc.moveDown(0.4);
  doc.x = M;
}

function para(doc: Doc, t: string, opts: { bullet?: boolean; color?: string; size?: number } = {}) {
  ensure(doc, 20);
  doc.font('Helvetica').fontSize(opts.size ?? 9.5).fillColor(opts.color ?? '#1e293b');
  doc.text(sanitize((opts.bullet ? '•  ' : '') + t), M + (opts.bullet ? 6 : 0), doc.y, { width: W - (opts.bullet ? 6 : 0), align: 'justify' });
  doc.moveDown(0.25);
  doc.x = M;
}

interface Col { title: string; width: number; align?: 'left' | 'right' | 'center' }

function table(doc: Doc, cols: Col[], rows: { cells: string[]; bold?: boolean; fill?: string; colors?: (string | undefined)[] }[], fontSize = 8) {
  const total = cols.reduce((a, c) => a + c.width, 0);
  const scale = W / total;
  const ws = cols.map((c) => c.width * scale);
  const drawHead = () => {
    ensure(doc, 24);
    const y = doc.y;
    doc.rect(M, y, W, 16).fill(NAVY);
    let x = M;
    doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('#ffffff');
    cols.forEach((c, i) => {
      doc.text(sanitize(c.title), x + 3, y + 4, { width: ws[i] - 6, align: c.align ?? 'left', lineBreak: false, ellipsis: true });
      x += ws[i];
    });
    doc.y = y + 16;
  };
  drawHead();
  rows.forEach((r, ri) => {
    doc.font(r.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    const heights = r.cells.map((c, i) => doc.heightOfString(sanitize(c), { width: ws[i] - 6 }));
    const h = Math.max(13, Math.min(40, Math.max(...heights) + 5));
    if (doc.y + h > doc.page.height - M - 30) {
      doc.addPage();
      drawHead();
    }
    const y = doc.y;
    if (r.fill) doc.rect(M, y, W, h).fill(r.fill);
    else if (ri % 2 === 1) doc.rect(M, y, W, h).fill(LIGHT);
    let x = M;
    r.cells.forEach((c, i) => {
      doc.font(r.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize).fillColor(r.colors?.[i] ?? '#1e293b');
      doc.text(sanitize(c), x + 3, y + 3, { width: ws[i] - 6, height: h - 3, align: cols[i].align ?? 'left', ellipsis: true });
      x += ws[i];
    });
    doc.y = y + h;
  });
  doc.x = M;
  doc.moveDown(0.5);
}

function donut(doc: Doc, data: { name: string; value: number; pct?: number }[], cur: string, label: string) {
  const total = data.reduce((a, d) => a + d.value, 0);
  if (!total) return para(doc, 'Aucune donnée à représenter.', { color: GREY });
  ensure(doc, 170);
  const cx = M + 80, cy = doc.y + 75, R = 68, r = 38;
  let a0 = -Math.PI / 2;
  data.forEach((d, i) => {
    const a1 = a0 + (d.value / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (ang: number, rad: number) => `${cx + rad * Math.cos(ang)} ${cy + rad * Math.sin(ang)}`;
    if (data.length === 1) {
      doc.circle(cx, cy, R).fill(PALETTE[0]);
    } else {
      doc.path(`M ${p(a0, R)} A ${R} ${R} 0 ${large} 1 ${p(a1, R)} L ${p(a1, r)} A ${r} ${r} 0 ${large} 0 ${p(a0, r)} Z`).fill(PALETTE[i % PALETTE.length]);
    }
    a0 = a1;
  });
  doc.circle(cx, cy, r).fill('#ffffff');
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(NAVY).text(sanitize(label), cx - r + 4, cy - 8, { width: 2 * r - 8, align: 'center' });
  let ly = cy - R + 4;
  data.forEach((d, i) => {
    doc.rect(M + 175, ly, 9, 9).fill(PALETTE[i % PALETTE.length]);
    const pct = d.pct ?? Math.round((d.value / total) * 1000) / 10;
    doc.font('Helvetica').fontSize(8.5).fillColor('#1e293b').text(sanitize(`${d.name} : ${formatMoney(BigInt(Math.round(d.value * 100)), cur)} (${String(pct).replace('.', ',')} %)`), M + 190, ly, { width: W - 190 });
    ly += 14;
  });
  doc.y = Math.max(cy + R + 12, ly + 6);
  doc.x = M;
}

function hbars(doc: Doc, data: { name: string; value: number }[], cur: string, color = NAVY) {
  if (!data.length) return para(doc, 'Aucune donnée à représenter.', { color: GREY });
  const max = Math.max(...data.map((d) => Math.abs(d.value))) || 1;
  data.forEach((d) => {
    ensure(doc, 18);
    const y = doc.y;
    doc.font('Helvetica').fontSize(8).fillColor('#1e293b').text(sanitize(d.name), M, y + 2, { width: 140, ellipsis: true, lineBreak: false });
    const bw = (Math.abs(d.value) / max) * (W - 260);
    doc.rect(M + 145, y + 1, Math.max(bw, 1), 10).fill(color);
    doc.fillColor('#1e293b').text(sanitize(formatMoney(BigInt(Math.round(d.value * 100)), cur)), M + 150 + bw, y + 2, { width: 120, lineBreak: false });
    doc.y = y + 15;
  });
  doc.x = M;
  doc.moveDown(0.4);
}

function waterfall(doc: Doc, data: { name: string; base: number; value: number; kind: string }[]) {
  if (!data.length) return;
  ensure(doc, 190);
  const top = doc.y + 5, H = 130;
  const max = Math.max(...data.map((d) => d.base + d.value)) || 1;
  const bw = W / data.length;
  doc.moveTo(M, top + H).lineTo(M + W, top + H).lineWidth(0.5).strokeColor('#94a3b8').stroke();
  data.forEach((d, i) => {
    const h = (d.value / max) * H;
    const y = top + H - ((d.base + d.value) / max) * H;
    const color = d.kind === 'total' ? NAVY : d.kind === 'up' ? GREEN : RED;
    doc.rect(M + i * bw + bw * 0.15, y, bw * 0.7, Math.max(h, 0.8)).fill(color);
    doc.font('Helvetica').fontSize(6).fillColor('#334155').text(sanitize(d.name), M + i * bw, top + H + 3, { width: bw, align: 'center' });
  });
  doc.y = top + H + 34;
  doc.x = M;
}

export async function renderPdf(d: ReportData): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: M, bufferPages: true, info: { Title: sanitize(`${d.title} — ${d.period}`), Author: sanitize(d.settings.author || 'CashPilot'), Creator: 'CashPilot' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
  const cur = d.params.currency;
  const f = (x: Cents) => formatMoney(x, cur);
  const s = d.s;

  header(doc, d);
  if (d.params.type === 'hierarchie') {
    doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
    doc.text(sanitize(`Kinshasa, le ${frLongDate(d.generatedAt)}`), { width: W, align: 'right' });
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').text(sanitize(`À l'attention de ${d.settings.recipient}`), { width: W, align: 'right' });
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(NAVY).text('NOTE FINANCIÈRE', { width: W, align: 'center' });
    doc.font('Helvetica').fontSize(9.5).fillColor(GREY).text(sanitize(`${d.period} — Devise : ${cur}`), { width: W, align: 'center' });
    if (d.workspace.is_demo) doc.font('Helvetica-Bold').fontSize(9).fillColor(ORANGE).text('DONNÉES DE DÉMONSTRATION', { width: W, align: 'center' });
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#1e293b').text('Objet : ', { continued: true }).font('Helvetica').text(sanitize(d.params.object || `Situation financière — ${d.period.toLowerCase()}`));
    doc.moveDown(0.6);
    section(doc, 'I. Présentation succincte');
    para(doc, `J'ai l'honneur de porter à votre connaissance la situation des fonds placés sous ma gestion pour la période indiquée en objet. Les montants ci-après sont établis exclusivement à partir des opérations enregistrées et validées dans l'application CashPilot.`);
    section(doc, 'II. Situation des ressources');
    table(doc, [{ title: 'Rubrique', width: 70 }, { title: 'Montant', width: 30, align: 'right' }], [
      { cells: ["Solde d'ouverture", f(s.opening)] },
      { cells: ['Entrées de la période', f(s.total_entrees)] },
      { cells: ['Total des ressources', f(s.fonds_a_gerer)], bold: true, fill: '#e2e8f0' },
    ], 9);
    section(doc, 'III. Affectation des fonds');
    table(doc, [{ title: 'Emploi', width: 70 }, { title: 'Montant', width: 30, align: 'right' }], [
      { cells: ['Dépôts bancaires', f(s.depots_bancaires)] },
      { cells: ['Dépenses effectives', f(s.depenses_effectives)] },
      { cells: ['Prêts accordés (créances à recouvrer)', f(s.prets_accordes)] },
      ...(s.transferts_sortants ? [{ cells: ['Transferts sortants', f(s.transferts_sortants)] }] : []),
      { cells: ['Manquants de caisse (présentés séparément)', f(s.manquants)], colors: [undefined, s.manquants ? RED : undefined] },
      ...(s.excedents ? [{ cells: ['Excédents de caisse', f(s.excedents)] }] : []),
    ], 9);
    section(doc, 'IV. Disponibilités restantes');
    para(doc, `Le solde disponible en espèces s'établit à ${f(s.closing)}.${d.physical.declared !== null ? ` Le dernier comptage physique (${frDate(d.physical.date)}) fait ressortir ${f(d.physical.declared)}.` : ''} Les avoirs bancaires théoriques suivis s'élèvent à ${f(d.bankTheoretical)} (sous réserve de rapprochement avec les relevés bancaires).`);
    if (d.receivables > 0n) para(doc, `Les créances restant à recouvrer s'élèvent à ${f(d.receivables)}.`);
    section(doc, "V. Points d'attention");
    if (d.attention.length) d.attention.forEach((a) => para(doc, a, { bullet: true }));
    else para(doc, "Aucun point d'attention particulier n'est relevé sur la période.");
    section(doc, 'VI. Opérations à régulariser');
    if (d.toRegularize.length) d.toRegularize.forEach((a) => para(doc, a, { bullet: true }));
    else para(doc, 'Aucune opération en attente de régularisation.');
    if (d.params.observations) { section(doc, 'Observations'); para(doc, d.params.observations); }
    section(doc, 'VII. Conclusion');
    para(doc, d.params.conclusion || `La situation présentée est conforme aux écritures enregistrées. Je reste à votre disposition pour toute précision ou pièce justificative complémentaire.`);
    para(doc, 'Je vous prie d’agréer, Monsieur le Directeur, l’expression de ma haute considération.');
  } else {
    title(doc, d);
    // Cartes clés
    const cards = [
      ['Solde initial', s.opening, NAVY], ['Total ressources', s.fonds_a_gerer, NAVY], ['Dépôts bancaires', s.depots_bancaires, NAVY],
      ['Autres décaissements', s.autres_decaissements, RED], ['Manquants', s.manquants, ORANGE], ['Solde final disponible', s.closing, GREEN],
    ] as const;
    const cw = (W - 10) / 3;
    const y0 = doc.y;
    cards.forEach((c, i) => {
      const x = M + (i % 3) * (cw + 5), y = y0 + Math.floor(i / 3) * 46;
      doc.roundedRect(x, y, cw, 40, 4).fill(LIGHT);
      doc.rect(x, y, 3, 40).fill(c[2]);
      doc.font('Helvetica').fontSize(8).fillColor(GREY).text(sanitize(c[0]), x + 9, y + 6, { width: cw - 12 });
      doc.font('Helvetica-Bold').fontSize(11.5).fillColor(c[2]).text(sanitize(f(c[1])), x + 9, y + 20, { width: cw - 12 });
    });
    doc.y = y0 + 98;
    doc.x = M;

    section(doc, d.params.type === 'synthetique' ? 'Situation des fonds' : 'Tableau récapitulatif général');
    const hasPrev = !!d.prev;
    table(doc,
      hasPrev ? [{ title: 'Rubrique', width: 46 }, { title: 'Période', width: 20, align: 'right' }, { title: 'Période précédente', width: 20, align: 'right' }, { title: 'Variation', width: 14, align: 'right' }] : [{ title: 'Rubrique', width: 70 }, { title: 'Montant', width: 30, align: 'right' }],
      summaryRows(d).map((r) => ({
        cells: hasPrev ? [(r.indent ? '    ' : '') + r.label, f(r.value), r.prev !== undefined ? f(r.prev) : '', variation(r.value, r.prev)] : [(r.indent ? '    ' : '') + r.label, f(r.value)],
        bold: r.bold, fill: r.bold ? '#e2e8f0' : undefined,
      })), 8.5);
    para(doc, `Contrôle d'égalité : ressources ${f(s.fonds_a_gerer + s.excedents + (s.regularisations > 0n ? s.regularisations : 0n))} = dépôts ${f(s.depots_bancaires)} + autres décaissements ${f(s.autres_decaissements)}${s.transferts_sortants ? ` + transferts ${f(s.transferts_sortants)}` : ''} + manquants ${f(s.manquants)}${s.regularisations < 0n ? ` + régularisations ${f(-s.regularisations)}` : ''} + solde final ${f(s.closing)} — ${s.check_ok ? 'VÉRIFIÉE' : 'NON VÉRIFIÉE'}.`, { size: 8.5, color: s.check_ok ? GREEN : RED });

    section(doc, 'Répartition des fonds');
    donut(doc, d.allocation, cur, 'Emplois des ressources');

    if (d.params.type !== 'synthetique') {
      if (d.consolidated?.length) {
        section(doc, `Situation consolidée (référence ${d.referenceCurrency})`);
        table(doc, [{ title: 'Devise', width: 14 }, { title: 'Solde final', width: 28, align: 'right' }, { title: 'Taux utilisé', width: 30 }, { title: `Contre-valeur ${d.referenceCurrency}`, width: 28, align: 'right' }],
          d.consolidated.map((c) => ({ cells: [c.currency, formatMoney(c.closing, c.currency), c.rate ? `${c.rate} (${frDate(c.rateDate)})` : 'Taux manquant — non converti', c.converted !== null ? formatMoney(c.converted, d.referenceCurrency) : '—'] })), 8.5);
      }
      section(doc, 'Journal chronologique des transactions');
      table(doc, [{ title: 'N°', width: 5 }, { title: 'Date', width: 11 }, { title: 'Réf.', width: 15 }, { title: 'Libellé', width: 25 }, { title: 'Bénéficiaire', width: 16 }, { title: 'Entrées', width: 13, align: 'right' }, { title: 'Sorties', width: 13, align: 'right' }, { title: 'Solde', width: 14, align: 'right' }],
        [{ cells: ['', '', '', "Solde d'ouverture", '', '', '', f(s.opening)], bold: true }, ...d.journal.map((j) => ({
          cells: [String(j.n), frDate(j.date, true), j.number, j.label, j.beneficiary, j.in ? formatMoney(j.in, '') : '', j.out ? formatMoney(j.out, '') : '', formatMoney(j.balance, '')],
          colors: [undefined, undefined, undefined, undefined, undefined, GREEN, RED, undefined],
        })), { cells: ['', '', '', 'Totaux / solde final', '', formatMoney(d.journal.reduce((a, j) => a + j.in, 0n), ''), formatMoney(d.journal.reduce((a, j) => a + j.out, 0n), ''), f(s.closing)], bold: true, fill: '#e2e8f0' }], 7);

      section(doc, 'Situation des dépôts bancaires');
      if (d.deposits.length) {
        table(doc, [{ title: 'Date', width: 14 }, { title: 'N°', width: 18 }, { title: 'Banque', width: 26 }, { title: 'Référence', width: 18 }, { title: 'Montant', width: 16, align: 'right' }, { title: 'Confirmé', width: 10, align: 'center' }],
          [...d.deposits.map((x) => ({ cells: [frDate(x.date), x.number, x.bank, x.reference, formatMoney(x.amount, ''), x.confirmed ? 'Oui' : 'Non'], colors: [undefined, undefined, undefined, undefined, undefined, x.confirmed ? GREEN : ORANGE] })),
            { cells: ['', '', 'Total', '', f(s.depots_bancaires), ''], bold: true, fill: '#e2e8f0' }], 8);
        hbars(doc, d.charts.depositsByBank, cur, NAVY);
      } else para(doc, 'Aucun dépôt bancaire sur la période.', { color: GREY });

      section(doc, 'Répartition des dépenses effectives par catégorie');
      if (d.categories.length) {
        table(doc, [{ title: 'Catégorie', width: 60 }, { title: 'Montant', width: 25, align: 'right' }, { title: '%', width: 15, align: 'right' }],
          [...d.categories.map((c) => ({ cells: [c.name, f(c.amount), `${String(c.pct).replace('.', ',')} %`] })), { cells: ['Total des dépenses effectives', f(s.depenses_effectives), '100 %'], bold: true, fill: '#e2e8f0' }], 8.5);
        donut(doc, d.charts.expensesByCategory.slice(0, 10), cur, 'Dépenses');
      } else para(doc, 'Aucune dépense effective sur la période.', { color: GREY });

      section(doc, 'Situation des prêts et créances');
      if (d.loans.length) {
        table(doc, [{ title: 'Débiteur', width: 22 }, { title: 'Date', width: 12 }, { title: 'Échéance', width: 12 }, { title: 'Accordé', width: 15, align: 'right' }, { title: 'Remboursé', width: 15, align: 'right' }, { title: 'Restant dû', width: 15, align: 'right' }, { title: 'Statut', width: 17 }],
          d.loans.map((l) => ({ cells: [l.debtor, frDate(l.date), frDate(l.due), formatMoney(l.principal, ''), formatMoney(l.repaid, ''), formatMoney(l.remaining, ''), l.status] })), 8);
      } else para(doc, 'Aucun prêt enregistré dans cette devise.', { color: GREY });

      section(doc, 'État des opérations non justifiées');
      if (d.unjustified.length) {
        table(doc, [{ title: 'N°', width: 18 }, { title: 'Date', width: 13 }, { title: 'Libellé', width: 37 }, { title: 'Montant', width: 16, align: 'right' }, { title: 'Statut', width: 16 }],
          d.unjustified.map((u) => ({ cells: [u.number, frDate(u.date), u.label, formatMoney(u.amount, ''), u.status] })), 8);
      } else para(doc, 'Toutes les opérations de la période sont justifiées.', { color: GREEN });

      section(doc, 'Rapprochement de caisse');
      if (d.closures.length) {
        table(doc, [{ title: 'Date', width: 13 }, { title: 'Caisse', width: 22 }, { title: 'Théorique', width: 16, align: 'right' }, { title: 'Physique', width: 16, align: 'right' }, { title: 'Écart', width: 13, align: 'right' }, { title: 'Traitement / statut', width: 20 }],
          d.closures.map((c) => ({ cells: [frDate(c.date), c.account, formatMoney(c.theoretical, ''), formatMoney(c.physical, ''), formatMoney(c.gap, '', { sign: true }), `${c.treatment} — ${c.status}`], colors: [undefined, undefined, undefined, undefined, c.gap.startsWith('-') ? RED : c.gap === '0.00' ? GREEN : ORANGE, undefined] })), 8);
      } else para(doc, 'Aucune clôture de caisse enregistrée sur la période.', { color: GREY });

      section(doc, 'Passage du solde initial au solde final');
      waterfall(doc, d.charts.waterfall);
    }

    section(doc, 'Observations');
    d.autoObservations.forEach((o) => para(doc, o, { bullet: true }));
    if (d.params.observations) para(doc, d.params.observations, { bullet: true });
    if (d.attention.length && d.params.type !== 'synthetique') {
      section(doc, "Points d'attention");
      d.attention.forEach((a) => para(doc, a, { bullet: true, color: ORANGE }));
    }
    if (d.params.conclusion) { section(doc, 'Conclusion'); para(doc, d.params.conclusion); }
  }

  // Signature
  ensure(doc, 110);
  doc.moveDown(1.2);
  const sy = doc.y;
  doc.font('Helvetica').fontSize(9.5).fillColor('#1e293b').text(sanitize(`Fait le ${frLongDate(d.generatedAt)}`), M + W / 2, sy, { width: W / 2, align: 'center' });
  doc.font('Helvetica-Bold').text(sanitize(d.settings.signature_label), M + W / 2, doc.y + 4, { width: W / 2, align: 'center' });
  doc.rect(M + W / 2 + 30, doc.y + 6, W / 2 - 60, 46).lineWidth(0.5).strokeColor('#cbd5e1').stroke();
  doc.font('Helvetica').fontSize(9).text(sanitize(d.settings.author || ''), M + W / 2, doc.y + 58, { width: W / 2, align: 'center' });
  if (d.settings.author_title) doc.fontSize(8).fillColor(GREY).text(sanitize(d.settings.author_title), M + W / 2, doc.y, { width: W / 2, align: 'center' });

  // Pied de page sur chaque page
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    const bottom = doc.page.height - M + 8;
    doc.moveTo(M, bottom - 6).lineTo(M + W, bottom - 6).lineWidth(0.5).strokeColor('#cbd5e1').stroke();
    doc.font('Helvetica').fontSize(7).fillColor(GREY);
    doc.text(sanitize(`${d.settings.footer} — Généré par CashPilot le ${frDate(d.generatedAt, true)}`), M, bottom, { width: W - 60, lineBreak: false });
    doc.text(`Page ${i - range.start + 1}/${range.count}`, M + W - 60, bottom, { width: 60, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}
