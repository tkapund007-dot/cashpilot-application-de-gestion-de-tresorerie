/** Version HTML imprimable (aperçu avant exportation et impression directe). */
import { Cents, formatMoney } from '../money';
import { frDate, frLongDate } from '../dates';
import { ReportData, summaryRows, variation } from './data';

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const PALETTE = ['#16264d', '#c9a14a', '#059669', '#dc2626', '#ea580c', '#5371b2', '#7c3aed', '#0891b2', '#a16207', '#be185d', '#475569', '#65a30d'];

function donutSvg(data: { name: string; value: number; pct?: number }[], cur: string): string {
  const total = data.reduce((a, d) => a + d.value, 0);
  if (!total) return '<p class="muted">Aucune donnée.</p>';
  let a0 = -Math.PI / 2;
  const R = 70, r = 40, c = 80;
  const paths = data.map((d, i) => {
    const a1 = a0 + (d.value / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (ang: number, rad: number) => `${(c + rad * Math.cos(ang)).toFixed(2)} ${(c + rad * Math.sin(ang)).toFixed(2)}`;
    const path = data.length === 1 ? `<circle cx="${c}" cy="${c}" r="${(R + r) / 2}" fill="none" stroke="${PALETTE[0]}" stroke-width="${R - r}"/>` : `<path d="M ${p(a0, R)} A ${R} ${R} 0 ${large} 1 ${p(a1, R)} L ${p(a1, r)} A ${r} ${r} 0 ${large} 0 ${p(a0, r)} Z" fill="${PALETTE[i % PALETTE.length]}"/>`;
    a0 = a1;
    return path;
  });
  const legend = data.map((d, i) => `<li><span style="background:${PALETTE[i % PALETTE.length]}"></span>${esc(d.name)} : <b>${esc(formatMoney(BigInt(Math.round(d.value * 100)), cur))}</b> (${String(d.pct ?? Math.round((d.value / total) * 1000) / 10).replace('.', ',')} %)</li>`).join('');
  return `<div class="chart"><svg width="160" height="160" viewBox="0 0 160 160">${paths.join('')}</svg><ul class="legend">${legend}</ul></div>`;
}

function table(headers: string[], rows: string[][], opts: { right?: number[]; bold?: number[] } = {}) {
  return `<table><thead><tr>${headers.map((h, i) => `<th class="${opts.right?.includes(i) ? 'r' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r, ri) => `<tr class="${opts.bold?.includes(ri) ? 'b' : ''}">${r.map((c, i) => `<td class="${opts.right?.includes(i) ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

export function renderHtml(d: ReportData, autoPrint = false): string {
  const cur = d.params.currency;
  const f = (x: Cents) => formatMoney(x, cur);
  const s = d.s;
  const r = d.settings;
  const parts: string[] = [];
  const logo = r.logo_data_url && /^data:image\//.test(r.logo_data_url) ? `<img src="${esc(r.logo_data_url)}" class="logo" alt="">` : '';
  parts.push(`<header>${logo}<div><div class="org">${esc(r.header)}</div>${r.organisation ? `<div class="muted">${esc(r.organisation)}</div>` : ''}</div></header>`);
  if (d.params.type === 'hierarchie') {
    parts.push(`<p class="right">Kinshasa, le ${esc(frLongDate(d.generatedAt))}</p><p class="right"><b>À l'attention de ${esc(r.recipient)}</b></p>`);
    parts.push(`<h1>NOTE FINANCIÈRE</h1><p class="center muted">${esc(d.period)} — Devise : ${cur}</p>${d.workspace.is_demo ? '<p class="center demo">DONNÉES DE DÉMONSTRATION</p>' : ''}`);
    parts.push(`<p><b>Objet :</b> ${esc(d.params.object || `Situation financière — ${d.period.toLowerCase()}`)}</p>`);
    parts.push(`<h2>I. Présentation succincte</h2><p>J'ai l'honneur de porter à votre connaissance la situation des fonds placés sous ma gestion pour la période indiquée en objet. Les montants ci-après sont établis exclusivement à partir des opérations enregistrées et validées dans l'application CashPilot.</p>`);
    parts.push(`<h2>II. Situation des ressources</h2>${table(['Rubrique', 'Montant'], [["Solde d'ouverture", f(s.opening)], ['Entrées de la période', f(s.total_entrees)], ['Total des ressources', f(s.fonds_a_gerer)]], { right: [1], bold: [2] })}`);
    parts.push(`<h2>III. Affectation des fonds</h2>${table(['Emploi', 'Montant'], [['Dépôts bancaires', f(s.depots_bancaires)], ['Dépenses effectives', f(s.depenses_effectives)], ['Prêts accordés (créances à recouvrer)', f(s.prets_accordes)], ...(s.transferts_sortants ? [['Transferts sortants', f(s.transferts_sortants)]] : []), ['Manquants de caisse (présentés séparément)', f(s.manquants)], ...(s.excedents ? [['Excédents de caisse', f(s.excedents)]] : [])], { right: [1] })}`);
    parts.push(`<h2>IV. Disponibilités restantes</h2><p>Le solde disponible en espèces s'établit à <b>${f(s.closing)}</b>.${d.physical.declared !== null ? ` Le dernier comptage physique (${frDate(d.physical.date)}) fait ressortir ${f(d.physical.declared)}.` : ''} Les avoirs bancaires théoriques suivis s'élèvent à ${f(d.bankTheoretical)} (sous réserve de rapprochement avec les relevés bancaires).${d.receivables > 0n ? ` Les créances restant à recouvrer s'élèvent à ${f(d.receivables)}.` : ''}</p>`);
    parts.push(`<h2>V. Points d'attention</h2><ul>${(d.attention.length ? d.attention : ["Aucun point d'attention particulier n'est relevé sur la période."]).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`);
    parts.push(`<h2>VI. Opérations à régulariser</h2><ul>${(d.toRegularize.length ? d.toRegularize : ['Aucune opération en attente de régularisation.']).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`);
    if (d.params.observations) parts.push(`<h2>Observations</h2><p>${esc(d.params.observations)}</p>`);
    parts.push(`<h2>VII. Conclusion</h2><p>${esc(d.params.conclusion || 'La situation présentée est conforme aux écritures enregistrées. Je reste à votre disposition pour toute précision ou pièce justificative complémentaire.')}</p><p>Je vous prie d'agréer, Monsieur le Directeur, l'expression de ma haute considération.</p>`);
  } else {
    parts.push(`<h1>${esc(d.title.toUpperCase())}</h1><p class="center muted">${esc(d.period)} — Devise : ${cur}</p>${d.workspace.is_demo ? '<p class="center demo">DONNÉES DE DÉMONSTRATION — SANS VALEUR COMPTABLE</p>' : ''}`);
    const cards = [["Solde initial", s.opening, 'navy'], ['Total ressources', s.fonds_a_gerer, 'navy'], ['Dépôts bancaires', s.depots_bancaires, 'navy'], ['Autres décaissements', s.autres_decaissements, 'red'], ['Manquants', s.manquants, 'orange'], ['Solde final disponible', s.closing, 'green']] as const;
    parts.push(`<div class="cards">${cards.map(([l, v, c]) => `<div class="card ${c}"><div class="muted">${l}</div><div class="v">${f(v)}</div></div>`).join('')}</div>`);
    const rows = summaryRows(d);
    parts.push(`<h2>${d.params.type === 'synthetique' ? 'Situation des fonds' : 'Tableau récapitulatif général'}</h2>`);
    parts.push(d.prev
      ? table(['Rubrique', 'Période', 'Période précédente', 'Variation'], rows.map((x) => [x.label, f(x.value), x.prev !== undefined ? f(x.prev) : '', variation(x.value, x.prev)]), { right: [1, 2, 3], bold: rows.map((x, i) => (x.bold ? i : -1)) })
      : table(['Rubrique', 'Montant'], rows.map((x) => [x.label, f(x.value)]), { right: [1], bold: rows.map((x, i) => (x.bold ? i : -1)) }));
    parts.push(`<p class="${s.check_ok ? 'ok' : 'ko'} small">Contrôle d'égalité ressources = emplois + solde final : ${s.check_ok ? 'VÉRIFIÉE' : 'NON VÉRIFIÉE'}.</p>`);
    parts.push(`<h2>Répartition des fonds</h2>${donutSvg(d.allocation, cur)}`);
    if (d.params.type !== 'synthetique') {
      if (d.consolidated?.length) parts.push(`<h2>Situation consolidée (${d.referenceCurrency})</h2>${table(['Devise', 'Solde final', 'Taux utilisé', 'Contre-valeur'], d.consolidated.map((c) => [c.currency, formatMoney(c.closing, c.currency), c.rate ? `${c.rate} (${frDate(c.rateDate)})` : 'Taux manquant — non converti', c.converted !== null ? formatMoney(c.converted, d.referenceCurrency) : '—']), { right: [1, 3] })}`);
      parts.push(`<h2>Journal chronologique des transactions</h2>${table(['N°', 'Date', 'Réf.', 'Libellé', 'Bénéficiaire', 'Entrées', 'Sorties', 'Solde'], [['', '', '', "Solde d'ouverture", '', '', '', f(s.opening)], ...d.journal.map((j) => [String(j.n), frDate(j.date, true), j.number, j.label, j.beneficiary, j.in ? formatMoney(j.in, '') : '', j.out ? formatMoney(j.out, '') : '', formatMoney(j.balance, '')]), ['', '', '', 'Solde final', '', '', '', f(s.closing)]], { right: [5, 6, 7], bold: [0, d.journal.length + 1] })}`);
      parts.push(`<h2>Situation des dépôts bancaires</h2>${d.deposits.length ? table(['Date', 'N°', 'Banque', 'Référence', 'Montant', 'Confirmé'], [...d.deposits.map((x) => [frDate(x.date), x.number, x.bank, x.reference, f(x.amount), x.confirmed ? 'Oui' : 'Non']), ['', '', 'Total', '', f(s.depots_bancaires), '']], { right: [4], bold: [d.deposits.length] }) : '<p class="muted">Aucun dépôt.</p>'}`);
      parts.push(`<h2>Dépenses effectives par catégorie</h2>${d.categories.length ? table(['Catégorie', 'Montant', '%'], [...d.categories.map((c) => [c.name, f(c.amount), `${String(c.pct).replace('.', ',')} %`]), ['Total', f(s.depenses_effectives), '100 %']], { right: [1, 2], bold: [d.categories.length] }) + donutSvg(d.charts.expensesByCategory.slice(0, 10), cur) : '<p class="muted">Aucune dépense.</p>'}`);
      parts.push(`<h2>Prêts et créances</h2>${d.loans.length ? table(['Débiteur', 'Date', 'Échéance', 'Accordé', 'Remboursé', 'Restant dû', 'Statut'], d.loans.map((l) => [l.debtor, frDate(l.date), frDate(l.due), formatMoney(l.principal, ''), formatMoney(l.repaid, ''), formatMoney(l.remaining, ''), l.status]), { right: [3, 4, 5] }) : '<p class="muted">Aucun prêt.</p>'}`);
      parts.push(`<h2>Opérations non justifiées</h2>${d.unjustified.length ? table(['N°', 'Date', 'Libellé', 'Montant', 'Statut'], d.unjustified.map((u) => [u.number, frDate(u.date), u.label, f(u.amount), u.status]), { right: [3] }) : '<p class="ok">Toutes les opérations sont justifiées.</p>'}`);
      parts.push(`<h2>Rapprochement de caisse</h2>${d.closures.length ? table(['Date', 'Caisse', 'Théorique', 'Physique', 'Écart', 'Traitement'], d.closures.map((c) => [frDate(c.date), c.account, formatMoney(c.theoretical, ''), formatMoney(c.physical, ''), formatMoney(c.gap, '', { sign: true }), `${c.treatment} — ${c.status}`]), { right: [2, 3, 4] }) : '<p class="muted">Aucune clôture sur la période.</p>'}`);
    }
    parts.push(`<h2>Observations</h2><ul>${[...d.autoObservations, ...(d.params.observations ? [d.params.observations] : [])].map((o) => `<li>${esc(o)}</li>`).join('')}</ul>`);
    if (d.attention.length && d.params.type !== 'synthetique') parts.push(`<h2>Points d'attention</h2><ul>${d.attention.map((a) => `<li class="warn">${esc(a)}</li>`).join('')}</ul>`);
    if (d.params.conclusion) parts.push(`<h2>Conclusion</h2><p>${esc(d.params.conclusion)}</p>`);
  }
  parts.push(`<div class="sign"><p>Fait le ${esc(frLongDate(d.generatedAt))}</p><p><b>${esc(r.signature_label)}</b></p><div class="box"></div><p>${esc(r.author || '')}</p><p class="muted small">${esc(r.author_title || '')}</p></div>`);
  parts.push(`<footer>${esc(r.footer)} — Généré par CashPilot le ${esc(frDate(d.generatedAt, true))}</footer>`);
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(d.title)} — ${esc(d.period)}</title><style>
  @page { size: A4; margin: 15mm; }
  body { font-family: Inter, Arial, sans-serif; color: #1e293b; font-size: 11px; max-width: 800px; margin: 0 auto; padding: 16px; background: #fff; }
  header { display:flex; gap:12px; align-items:center; border-bottom: 2px solid #c9a14a; padding-bottom: 8px; margin-bottom: 12px; }
  .logo { width: 48px; height: 48px; object-fit: contain; } .org { font-weight: 700; font-size: 15px; color: #16264d; }
  h1 { text-align:center; color:#16264d; font-size: 20px; margin: 10px 0 2px; } h2 { color:#16264d; font-size: 13px; border-left: 4px solid #c9a14a; padding-left: 8px; margin: 18px 0 6px; page-break-after: avoid; }
  .muted { color:#64748b; } .center { text-align:center; } .right { text-align:right; } .small { font-size: 10px; } .demo { color:#ea580c; font-weight:700; }
  .ok { color:#059669; } .ko { color:#dc2626; font-weight:700; } .warn { color:#c2410c; }
  table { width:100%; border-collapse: collapse; margin: 4px 0 8px; page-break-inside: auto; } tr { page-break-inside: avoid; }
  th { background:#16264d; color:#fff; text-align:left; padding:4px 6px; font-size:10px; } td { padding:3px 6px; border-bottom: 1px solid #e2e8f0; }
  tbody tr:nth-child(even) td { background:#f8fafc; } tr.b td { font-weight:700; background:#e2e8f0 !important; } .r { text-align:right; white-space:nowrap; }
  .cards { display:grid; grid-template-columns: repeat(3, 1fr); gap:6px; margin: 10px 0; } .card { background:#f1f5f9; border-left: 3px solid #16264d; padding: 6px 8px; border-radius: 4px; }
  .card .v { font-weight:700; font-size: 14px; } .card.red { border-color:#dc2626 } .card.red .v { color:#dc2626 } .card.green { border-color:#059669 } .card.green .v { color:#059669 } .card.orange { border-color:#ea580c } .card.orange .v { color:#ea580c } .card.navy .v { color:#16264d }
  .chart { display:flex; gap: 16px; align-items:center; } .legend { list-style:none; padding:0; margin:0; } .legend li { margin: 2px 0; } .legend span { display:inline-block; width:10px; height:10px; margin-right:6px; border-radius:2px; }
  .sign { margin: 30px 0 0 auto; width: 45%; text-align:center; page-break-inside: avoid; } .sign .box { border: 1px solid #cbd5e1; height: 60px; margin: 6px 20px; }
  footer { margin-top: 24px; border-top: 1px solid #cbd5e1; padding-top: 4px; font-size: 9px; color:#64748b; }
  </style></head><body>${parts.join('\n')}${autoPrint ? '<script>window.onload=function(){window.print()}</script>' : ''}</body></html>`;
}
