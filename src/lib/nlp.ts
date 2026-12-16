/**
 * Saisie intelligente en langage naturel — analyse 100 % locale (aucune donnée transmise à un service externe).
 * Exemple : « Aujourd'hui, j'ai reçu 8 000 USD et 10 000 USD. J'ai payé 1 500 USD pour l'abonnement de Musandji,
 *            500 USD pour une assistance médicale et prêté 2 000 USD à Monsieur Papy. »
 */
import { addDays } from './dates';

export interface ParsedOp {
  op_type: string;
  amount: string;
  currency: string;
  beneficiary_name: string | null;
  label: string;
  op_date: string;
  issues: string[];
  confidence: 'haute' | 'moyenne' | 'faible';
  source_text: string;
}

const MOIS: Record<string, number> = { janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12 };

const VERBS: { re: RegExp; type: string; dir: 'in' | 'out' | 'special' }[] = [
  { re: /\b(re[çc]u|re[çc]ois|reçoit|encaiss[ée]?|perçu|per[çc]ois|entr[ée]e?s?|approvisionn[ée]?|aliment[ée]?)\b/i, type: 'reception_fonds', dir: 'in' },
  { re: /\b(rembours[ée]? par|m'a rembours[ée]?|a rembours[ée]|recouvr[ée]?)\b/i, type: 'recouvrement_pret', dir: 'in' },
  { re: /\b(retir[ée]?|retrait)\b/i, type: 'retrait_bancaire', dir: 'in' },
  { re: /\b(d[ée]pos[ée]?|vers[ée]? (?:à|a|chez|sur)|d[ée]p[ôo]t|versement)\b/i, type: 'depot_bancaire', dir: 'out' },
  { re: /\b(pr[êe]t[ée]?|avanc[ée]?)\b/i, type: 'pret_accorde', dir: 'out' },
  { re: /\b(donn[ée]? en don|offert|don)\b/i, type: 'don', dir: 'out' },
  { re: /\b(rembours[ée]?)\b/i, type: 'remboursement_effectue', dir: 'out' },
  { re: /\b(transf[ée]r[ée]?|envoy[ée]?|transfert)\b/i, type: 'transfert_tiers', dir: 'out' },
  { re: /\b(contribu[ée]?|contribution|cotis[ée]?)\b/i, type: 'contribution', dir: 'out' },
  { re: /\b(manqu(?:e|ant)s?)\b/i, type: 'manquant', dir: 'special' },
  { re: /\b(pay[ée]?|r[ée]gl[ée]?|d[ée]pens[ée]?|achet[ée]?|sorti|d[ée]caiss[ée]?|donn[ée]?|remis)\b/i, type: 'autre_decaissement', dir: 'out' },
];

const CATEGORY_HINTS: { re: RegExp; type: string }[] = [
  { re: /abonnement/i, type: 'abonnements' },
  { re: /m[ée]dic|sant[ée]|h[ôo]pital|clinique|pharmac|soin/i, type: 'frais_medicaux' },
  { re: /universit|[ée]cole|scolar|minerval|frais acad/i, type: 'frais_scolaires' },
  { re: /carburant|essence|transport|taxi|gasoil|v[ée]hicule/i, type: 'transport_carburant' },
  { re: /ration/i, type: 'ration' },
  { re: /courses|march[ée]|supermarch/i, type: 'courses_maison' },
  { re: /protocol/i, type: 'frais_protocolaires' },
  { re: /mission/i, type: 'frais_mission' },
  { re: /m[ée]nage|loyer|[ée]lectricit|snel|regideso|eau\b/i, type: 'charges_menage' },
  { re: /\bdons?\b|offert/i, type: 'don' },
  { re: /contribution|cotisation/i, type: 'contribution' },
];

const CUR_RE = '(usd|us\\$|\\$|dollars?|cdf|fc|francs?(?:\\s+congolais)?|eur|€|euros?)';
const NUM_RE = '(\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})+|\\d+)(?:[,.](\\d{1,2}))?(?!\\d)';
const AMOUNT_RE = new RegExp(`(?:${CUR_RE}\\s*)?${NUM_RE}\\s*(k|mille|millions?)?\\s*${CUR_RE}?`, 'gi');

function normCur(c?: string | null): string | null {
  if (!c) return null;
  const s = c.toLowerCase();
  if (/usd|\$|dollar/.test(s)) return 'USD';
  if (/cdf|fc|franc/.test(s)) return 'CDF';
  if (/eur|€/.test(s)) return 'EUR';
  return null;
}

function detectDate(text: string, today: string): { date: string | null; matched: string | null } {
  const t = text.toLowerCase();
  if (/avant[- ]hier/.test(t)) return { date: addDays(today, -2), matched: 'avant-hier' };
  if (/\bhier\b/.test(t)) return { date: addDays(today, -1), matched: 'hier' };
  if (/aujourd'?hui|ce jour|ce matin|cet apr[eè]s|ce soir/.test(t)) return { date: today, matched: "aujourd'hui" };
  let m = t.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : Number(today.slice(0, 4));
    return { date: `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`, matched: m[0] };
  }
  m = t.match(/\b(?:le\s+)?(\d{1,2}|1er)\s+(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)(?:\s+(\d{4}))?/);
  if (m) {
    const d = m[1] === '1er' ? 1 : Number(m[1]);
    const mo = MOIS[m[2].normalize('NFC')] ?? MOIS[m[2].replace('é', 'e').replace('û', 'u')];
    const y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    return { date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, matched: m[0] };
  }
  return { date: null, matched: null };
}

function cleanName(s: string): string | null {
  const x = s.replace(/^(?:de|du|des|à|a|au|aux|pour|chez|l'|la|le|les|une?|mon|ma|mes|son|sa)\s+/gi, '').trim().replace(/[.,;:]+$/, '');
  return x.length >= 2 ? x : null;
}

/** Extrait un bénéficiaire probable du contexte qui suit (ou précède) le montant. */
function detectBeneficiary(after: string, before: string): string | null {
  const titles = '(?:Monsieur|Madame|Mademoiselle|M\\.|Mme|Mlle|Maître|Me|Dr|Docteur|Papa|Maman|Pasteur|Abbé|Frère|Sœur)';
  const reTitle = new RegExp(`(${titles}\\s+[A-ZÀ-Ý][\\wÀ-ÿ'-]+(?:\\s+[A-ZÀ-Ý][\\wÀ-ÿ'-]+)?)`);
  for (const ctx of [after, before]) {
    const m = ctx.match(reTitle);
    if (m) return m[1].trim();
  }
  // « à X », « de X », « pour X » suivi d'un mot à majuscule
  const m2 = after.match(/\b(?:à|a|au|de|du|pour|chez)\s+([A-ZÀ-Ý][\wÀ-ÿ'-]+(?:\s+[A-ZÀ-Ý][\wÀ-ÿ'-]+){0,2})/);
  if (m2) return cleanName(m2[1]);
  const m3 = before.match(/\b(?:de|par|à)\s+([A-ZÀ-Ý][\wÀ-ÿ'-]+(?:\s+[A-ZÀ-Ý][\wÀ-ÿ'-]+){0,2})\s*$/);
  if (m3) return cleanName(m3[1]);
  return null;
}

function describe(after: string): string {
  const s = after.replace(/^\s*(?:,|et)\s*/i, '').split(/[.;\n]|,(?!\d)|\bet\b(?=\s+(?:j'ai|ai|pay|pr[êe]t|donn|d[ée]pos|re[çc]u|\d))/i)[0] ?? '';
  return s.replace(/^\s*(?:pour|à titre de|au titre de|comme)\s+/i, '').trim().replace(/^(l'|la |le |les |une |un |des )/i, '').slice(0, 120);
}

export function parseNaturalText(text: string, today: string, defaultCurrency = 'USD'): { ops: ParsedOp[]; warnings: string[] } {
  const warnings: string[] = [];
  const ops: ParsedOp[] = [];
  // Neutraliser les dates numériques pour ne pas les confondre avec des montants
  const masked = text.replace(/\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/g, (m) => '#'.repeat(m.length))
    .replace(/\b(\d{1,2}|1er)(\s+(?:janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre))(\s+\d{4})?/gi, (m) => '#'.repeat(m.length));
  const sentences: { start: number; end: number }[] = [];
  let st = 0;
  for (let i = 0; i <= masked.length; i++) {
    if (i === masked.length || /[.!?\n]/.test(masked[i]) && !/\d/.test(masked[i + 1] ?? '')) {
      if (i > st) sentences.push({ start: st, end: i });
      st = i + 1;
    }
  }
  let globalDate = detectDate(text, today).date ?? today;
  for (const sen of sentences) {
    const sText = text.slice(sen.start, sen.end);
    const sMasked = masked.slice(sen.start, sen.end);
    const sd = detectDate(sText, today);
    if (sd.date) globalDate = sd.date;
    const matches: { idx: number; end: number; amount: string; currency: string | null; raw: string }[] = [];
    AMOUNT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = AMOUNT_RE.exec(sMasked))) {
      const [raw, c1, intPart, dec, mult, c2] = m;
      if (!intPart) continue;
      let n = Number(intPart.replace(/[   .]/g, ''));
      let d = dec ? Number(dec.padEnd(2, '0')) : 0;
      if (mult) {
        const f = /k|mille/i.test(mult) ? 1000 : 1000000;
        const total = (n * 100 + d) * f;
        n = Math.floor(total / 100);
        d = total % 100;
      }
      const currency = normCur(c1) ?? normCur(c2);
      // Ignorer les petits nombres sans devise qui ressemblent à des heures/quantités
      if (!currency && !mult && n < 10) continue;
      matches.push({ idx: m.index, end: m.index + raw.length, amount: `${n}.${String(d).padStart(2, '0')}`, currency, raw: raw.trim() });
    }
    let currentVerb: (typeof VERBS)[number] | null = null;
    let lastCurrency: string | null = null;
    for (let i = 0; i < matches.length; i++) {
      const mt = matches[i];
      const prevEnd = i === 0 ? 0 : matches[i - 1].end;
      const nextStart = i + 1 < matches.length ? matches[i + 1].idx : sText.length;
      const before = sText.slice(prevEnd, mt.idx);
      const after = sText.slice(mt.end, nextStart);
      const issues: string[] = [];
      // Le dernier verbe rencontré avant le montant s'applique (sinon on hérite du précédent)
      let found: (typeof VERBS)[number] | null = null;
      let bestPos = -1;
      for (const v of VERBS) {
        const re = new RegExp(v.re.source, 'gi');
        let vm: RegExpExecArray | null;
        while ((vm = re.exec(before))) {
          if (vm.index > bestPos || (vm.index === bestPos && found && VERBS.indexOf(v) < VERBS.indexOf(found))) {
            bestPos = vm.index;
            found = v;
          }
        }
      }
      if (found) currentVerb = found;
      let opType = currentVerb?.type ?? null;
      if (!opType) {
        issues.push("Nature de l'opération non identifiée (entrée ou sortie ?)");
        opType = 'autre_decaissement';
      }
      const desc = describe(after);
      if (opType === 'autre_decaissement' || opType === 'remboursement_effectue' || opType === 'transfert_tiers') {
        const hint = CATEGORY_HINTS.find((h) => h.re.test(desc) || h.re.test(after.slice(0, 80)));
        if (hint) opType = hint.type;
      }
      if (/assistance/i.test(desc) && opType === 'autre_decaissement') opType = 'depense_personnelle';
      let currency: string | null = mt.currency ?? lastCurrency;
      if (!currency) {
        currency = defaultCurrency;
        issues.push(`Devise non précisée : ${defaultCurrency} retenue par défaut`);
      }
      lastCurrency = currency;
      const ben = detectBeneficiary(after.slice(0, 120), before);
      if (opType === 'pret_accorde' && !ben) issues.push('Nom du débiteur à préciser');
      if (opType === 'recouvrement_pret') issues.push('Sélectionnez le prêt remboursé');
      if (opType === 'depot_bancaire') issues.push('Précisez le compte bancaire destinataire');
      const op: ParsedOp = {
        op_type: opType,
        amount: mt.amount,
        currency,
        beneficiary_name: ben,
        label: desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : '',
        op_date: globalDate,
        issues,
        confidence: issues.length === 0 ? 'haute' : issues.length === 1 ? 'moyenne' : 'faible',
        source_text: (before.slice(-40) + mt.raw + after.slice(0, 60)).replace(/\s+/g, ' ').trim(),
      };
      ops.push(op);
    }
  }
  // Doublons au sein du texte
  const seen = new Map<string, number>();
  ops.forEach((o, i) => {
    const k = `${o.op_type}|${o.amount}|${o.currency}|${o.op_date}|${o.beneficiary_name ?? ''}`;
    if (seen.has(k)) {
      o.issues.push(`Doublon potentiel avec la ligne ${seen.get(k)! + 1}`);
      o.confidence = 'faible';
    } else seen.set(k, i);
  });
  if (!ops.length) warnings.push('Aucun montant reconnu. Exemple : « J’ai payé 500 USD pour les frais médicaux de Monsieur X ».');
  return { ops, warnings };
}
