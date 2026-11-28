/** Heuristics shared by source adapters to normalise job attributes. */

export type WorkMode = 'remote' | 'hybrid' | 'onsite' | 'unknown';
export type Period = 'month' | 'year' | 'week' | 'hour' | 'unknown';

export interface StipendInfo {
  min?: number;
  max?: number;
  currency?: string;
  period: Period;
  disclosed: boolean;
  unpaid: boolean;
  raw?: string;
}

const SYMBOLS: [RegExp, string][] = [
  [/₹|\bINR\b|\bRs\.?(?=\s?\d)|\brupees?\b/i, 'INR'],
  [/€|\bEUR\b|\beuros?\b/i, 'EUR'],
  [/£|\bGBP\b/i, 'GBP'],
  [/\bCHF\b/i, 'CHF'],
  [/\bS\$|\bSGD\b/i, 'SGD'],
  [/\bC\$|\bCAD\b/i, 'CAD'],
  [/\bA\$|\bAUD\b/i, 'AUD'],
  [/\bNOK\b/i, 'NOK'],
  [/\bSEK\b/i, 'SEK'],
  [/\bDKK\b/i, 'DKK'],
  [/\$|\bUSD\b/i, 'USD'],
];

export function detectCurrency(s: string): string | undefined {
  for (const [re, c] of SYMBOLS) if (re.test(s)) return c;
  return undefined;
}

function detectPeriod(s: string): Period {
  const t = s.toLowerCase();
  if (/(per|\/|a)\s*(hour|hr)\b|hourly/.test(t)) return 'hour';
  if (/(per|\/|a)\s*(week|wk)\b|weekly/.test(t)) return 'week';
  if (/(per|\/|a)\s*(month|mo)\b|monthly|\bpm\b|p\.m\./.test(t)) return 'month';
  if (/(per|\/|a)\s*(year|yr|annum)\b|annual|yearly|\bpa\b|p\.a\.|\bk\b|lpa|ctc/.test(t)) return 'year';
  return 'unknown';
}

function toNumber(raw: string, suffix?: string): number {
  let n = Number(raw.replace(/,/g, ''));
  const s = (suffix ?? '').toLowerCase();
  if (s === 'k') n *= 1000;
  else if (s === 'm') n *= 1_000_000;
  else if (s === 'l' || s === 'lakh' || s === 'lpa' || s === 'lakhs') n *= 100_000;
  return n;
}

/** Parses free-text pay such as "$40k - $60k", "₹10,000 /month", "€1.200 per month", "Unpaid". */
export function parseStipend(raw: string | undefined | null, fallbackCurrency?: string): StipendInfo {
  const text = (raw ?? '').trim();
  if (!text) return { period: 'unknown', disclosed: false, unpaid: false };
  if (/\bunpaid\b|\bno stipend\b|\bvolunteer\b/i.test(text)) return { period: 'unknown', disclosed: true, unpaid: true, raw: text };
  if (/not disclosed|undisclosed|competitive|negotiable|performance based|doe\b/i.test(text) && !/\d/.test(text)) {
    return { period: 'unknown', disclosed: false, unpaid: false, raw: text };
  }
  const nums = [...text.matchAll(/(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|l|lakhs?|lpa)?\b/gi)]
    .map((m) => toNumber(m[1], m[2]))
    .filter((n) => n > 0 && n < 50_000_000);
  if (!nums.length) return { period: 'unknown', disclosed: false, unpaid: false, raw: text };
  const currency = detectCurrency(text) ?? fallbackCurrency;
  let period = detectPeriod(text);
  const min = Math.min(...nums.slice(0, 2));
  const max = Math.max(...nums.slice(0, 2));
  if (period === 'unknown') {
    // Guess from magnitude: big numbers are usually annual salaries.
    if (currency === 'INR') period = max >= 200_000 ? 'year' : 'month';
    else period = max >= 15_000 ? 'year' : max <= 200 ? 'hour' : 'month';
  }
  return { min, max, currency, period, disclosed: Boolean(currency), unpaid: false, raw: text };
}

export function monthlyAmount(amount: number, period: Period): number | undefined {
  switch (period) {
    case 'month':
      return amount;
    case 'year':
      return amount / 12;
    case 'week':
      return amount * 4.33;
    case 'hour':
      return amount * 160;
    default:
      return undefined;
  }
}

const INTERN_RE = /\b(intern|interns|internship|trainee|working student|werkstudent|praktikum|praktikant(in)?|stagiaire|apprentice(ship)?|co-?op|student (developer|engineer|assistant)|summer analyst|industrial placement|placement year)\b/i;

export function looksLikeInternship(...texts: (string | undefined)[]): boolean {
  return texts.some((t) => t && INTERN_RE.test(t));
}

export function inferExperienceLevel(title: string, extra = ''): string {
  const t = `${title} ${extra}`.toLowerCase();
  if (looksLikeInternship(title)) return 'internship';
  if (/\b(senior|sr\.?|lead|principal|staff|head of|director|manager|vp|architect|chief)\b/.test(title.toLowerCase())) return 'senior';
  if (/\b(junior|jr\.?|entry[- ]level|graduate|new grad|fresher|associate|early career|0-1 years?|0-2 years?|trainee)\b/.test(t)) return 'entry';
  if (/\b(mid[- ]level|intermediate|[3-5]\+? years)\b/.test(t)) return 'mid';
  return 'unknown';
}

export function inferWorkMode(...texts: (string | undefined | boolean)[]): WorkMode {
  const t = texts.filter((x) => typeof x === 'string').join(' ').toLowerCase();
  if (/\bhybrid\b/.test(t)) return 'hybrid';
  if (/\b(fully remote|remote|work from home|wfh|anywhere|telecommute|distributed team)\b/.test(t)) return 'remote';
  if (/\b(on-?site|in[- ]office|in person|office-based)\b/.test(t)) return 'onsite';
  return 'unknown';
}

export function inferEmploymentType(raw: string | undefined, title: string): string {
  const t = `${raw ?? ''} ${title}`.toLowerCase();
  if (looksLikeInternship(t)) return 'internship';
  if (/part[- _]?time/.test(t)) return 'part-time';
  if (/contract|freelance|temporary/.test(t)) return 'contract';
  if (/full[- _]?time|permanent/.test(t)) return 'full-time';
  return 'unknown';
}

export function inferDuration(text: string): string {
  const m = text.match(/\b(\d{1,2})\s*(?:-|to)?\s*(\d{1,2})?\s*(months?|weeks?)\b(?=[^.]{0,40}\b(internship|duration|program|programme|period|long)\b)/i)
    ?? text.match(/\bduration\s*[:-]?\s*(\d{1,2})\s*(?:-|to)?\s*(\d{1,2})?\s*(months?|weeks?)/i);
  if (!m) return '';
  return m[2] ? `${m[1]}-${m[2]} ${m[3]}` : `${m[1]} ${m[3]}`;
}

export function inferExperienceText(text: string): string {
  const m = text.match(/\b(\d+)\s*\+?\s*(?:-|to)?\s*(\d+)?\s*\+?\s*years?\b[^.\n]{0,60}\bexperience\b/i);
  return m ? m[0].trim().slice(0, 120) : '';
}

export function parseDate(v: unknown): Date | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  let d: Date;
  if (typeof v === 'number') d = new Date(v < 1e12 ? v * 1000 : v);
  else d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return undefined;
  if (d.getFullYear() < 2000 || d.getTime() > Date.now() + 365 * 24 * 3600 * 1000 * 2) return undefined;
  return d;
}

/** Turns relative dates like "3 days ago" (Google Jobs) into absolute dates. */
export function parseRelativeDate(s: string | undefined): Date | undefined {
  if (!s) return undefined;
  const m = s.match(/(\d+)\+?\s*(minute|hour|day|week|month)s?\s*ago/i);
  if (!m) return parseDate(s);
  const n = Number(m[1]);
  const mult = { minute: 60e3, hour: 3600e3, day: 86400e3, week: 7 * 86400e3, month: 30 * 86400e3 }[m[2].toLowerCase() as 'day'];
  return new Date(Date.now() - n * mult);
}
