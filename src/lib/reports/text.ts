import { formatMoney, Cents } from '../money';
import { frDate, frLongDate } from '../dates';
import { ReportData, summaryRows, variation } from './data';

export function whatsappText(d: ReportData): string {
  const c = d.params.currency;
  const f = (x: Cents) => formatMoney(x, c, { decimals: false });
  const s = d.s;
  const lines = [
    `*CashPilot — Situation de caisse*`,
    `📅 ${d.period}`,
    d.workspace.is_demo ? '_(données de démonstration)_' : '',
    ``,
    `💼 Solde d'ouverture : *${f(s.opening)}*`,
    `➕ Entrées : ${f(s.total_entrees)}`,
    `💰 Total ressources : *${f(s.fonds_a_gerer)}*`,
    ``,
    `🏦 Dépôts bancaires : ${f(s.depots_bancaires)}`,
    `➖ Autres décaissements : ${f(s.autres_decaissements)}`,
    s.prets_accordes > 0n ? `   dont prêts (créances) : ${f(s.prets_accordes)}` : '',
    s.transferts_sortants > 0n ? `🔁 Transferts sortants : ${f(s.transferts_sortants)}` : '',
    s.manquants > 0n ? `⚠️ Manquant à justifier : ${f(s.manquants)}` : '',
    s.excedents > 0n ? `ℹ️ Excédent : ${f(s.excedents)}` : '',
    ``,
    `✅ *Solde final espèces : ${f(s.closing)}*`,
    d.physical.declared !== null ? `🧮 Comptage physique (${frDate(d.physical.date)}) : ${f(d.physical.declared)} — écart ${formatMoney(d.physical.gap ?? 0n, c, { decimals: false, sign: true })}` : '',
    d.receivables > 0n ? `📌 Créances à recouvrer : ${f(d.receivables)}` : '',
    d.unjustified.length ? `📎 Opérations sans justificatif : ${d.unjustified.length}` : '',
    ``,
    `Contrôle : ${f(s.fonds_a_gerer)} = ${f(s.depots_bancaires)} + ${f(s.autres_decaissements)}${s.transferts_sortants ? ' + ' + f(s.transferts_sortants) : ''} + ${f(s.manquants)} + ${f(s.closing)}${s.check_ok ? ' ✔️' : ' ❌'}`,
  ];
  return lines.filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n').trim();
}

export function plainText(d: ReportData): string {
  const c = d.params.currency;
  const f = (x: Cents) => formatMoney(x, c);
  const out: string[] = [];
  const r = d.settings;
  out.push(r.header, r.organisation || '', '', d.title.toUpperCase(), d.period, `Devise : ${c}`, d.workspace.is_demo ? 'DONNÉES DE DÉMONSTRATION' : '', '');
  if (d.params.type === 'hierarchie') {
    out.push(`À l'attention de : ${r.recipient}`, `Objet : ${d.params.object || `Situation financière — ${d.period.toLowerCase()}`}`, '');
  }
  out.push('SITUATION RÉCAPITULATIVE');
  for (const row of summaryRows(d)) out.push(`${row.indent ? '   ' : ''}${row.label.padEnd(48, '.')} ${f(row.value).padStart(22)}${d.prev && row.prev !== undefined ? `   (préc. ${f(row.prev)} ; ${variation(row.value, row.prev)})` : ''}`);
  out.push('');
  if (d.params.type !== 'synthetique') {
    out.push('JOURNAL DES OPÉRATIONS');
    for (const j of d.journal) out.push(`${String(j.n).padStart(3)}. ${frDate(j.date, true)}  ${j.number}  ${j.label}${j.beneficiary ? ' — ' + j.beneficiary : ''}  ${j.in ? '+' + f(j.in) : '-' + f(j.out)}  solde ${f(j.balance)}`);
    out.push('');
  }
  out.push('OBSERVATIONS');
  for (const o of d.autoObservations) out.push(`- ${o}`);
  if (d.params.observations) out.push(`- ${d.params.observations}`);
  if (d.attention.length) {
    out.push('', "POINTS D'ATTENTION");
    for (const a of d.attention) out.push(`- ${a}`);
  }
  if (d.params.conclusion) out.push('', 'CONCLUSION', d.params.conclusion);
  out.push('', `Fait le ${frLongDate(d.generatedAt)}`, r.signature_label, r.author || '', '', r.footer);
  return out.filter((x) => x !== null).join('\n');
}
