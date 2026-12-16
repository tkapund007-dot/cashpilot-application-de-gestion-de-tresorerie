/** Gestion des dates (heure locale de l'espace de travail, Kinshasa par défaut). */
export const APP_TZ = process.env.APP_TIMEZONE || 'Africa/Kinshasa';

export function todayLocal(tz = APP_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function nowLocal(tz = APP_TZ): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}:${g('second')}`;
}

function parse(d: string): Date {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}
export function fmtIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function addDays(d: string, n: number): string {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmtIso(x);
}
export function addMonths(d: string, n: number): string {
  const x = parse(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return fmtIso(x);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((parse(b).getTime() - parse(a).getTime()) / 86400000);
}

export type PeriodKey = 'today' | 'yesterday' | 'week' | 'month' | 'quarter' | 'year' | 'custom';

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  today: "Aujourd'hui",
  yesterday: 'Hier',
  week: 'Cette semaine',
  month: 'Ce mois',
  quarter: 'Ce trimestre',
  year: 'Cette année',
  custom: 'Période personnalisée',
};

/** Bornes inclusives [from, to] au format AAAA-MM-JJ. */
export function periodRange(key: PeriodKey, today: string, from?: string, to?: string): { from: string; to: string } {
  const t = parse(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  switch (key) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const d = addDays(today, -1); return { from: d, to: d }; }
    case 'week': {
      const dow = (t.getUTCDay() + 6) % 7; // lundi = 0
      return { from: addDays(today, -dow), to: today };
    }
    case 'month': return { from: fmtIso(new Date(Date.UTC(y, m, 1))), to: today };
    case 'quarter': return { from: fmtIso(new Date(Date.UTC(y, Math.floor(m / 3) * 3, 1))), to: today };
    case 'year': return { from: `${y}-01-01`, to: today };
    case 'custom':
    default:
      return { from: from || today, to: to || from || today };
  }
}

/** Période précédente de même durée (comparaison). */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const len = daysBetween(from, to) + 1;
  return { from: addDays(from, -len), to: addDays(from, -1) };
}

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export function frDate(d: string | null | undefined, withTime = false): string {
  if (!d) return '';
  const [date, time] = d.replace(' ', 'T').split('T');
  const [y, m, day] = date.split('-');
  const s = `${day}/${m}/${y}`;
  return withTime && time ? `${s} ${time.slice(0, 5)}` : s;
}

export function frLongDate(d: string): string {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return `${day === 1 ? '1er' : day} ${MOIS[m - 1]} ${y}`;
}

export function frPeriod(from: string, to: string): string {
  return from === to ? `Journée du ${frLongDate(from)}` : `Du ${frLongDate(from)} au ${frLongDate(to)}`;
}

export { MOIS };
