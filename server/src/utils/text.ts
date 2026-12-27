import { convert } from 'html-to-text';

/** Converts untrusted HTML into plain text. We never store or render source HTML. */
export function htmlToText(html: string | undefined | null, maxLength = 20000): string {
  if (!html) return '';
  const text = convert(String(html), {
    wordwrap: false,
    limits: { maxDepth: 100 }, // absurdly nested HTML would overflow the stack
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
      { selector: 'table', format: 'dataTable' },
    ],
  });
  return text.replace(/\n{3,}/g, '\n\n').trim().slice(0, maxLength);
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;|&apos;/g, "'")
    .replace(/&hellip;/g, '…')
    .replace(/&nbsp;/g, ' ');
}

export function normalizeForKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(inc|llc|ltd|limited|gmbh|pvt|private|corp|corporation|co|ag|sa|bv|plc)\b\.?/g, '')
    .replace(/\(m\/w\/d\)|\(f\/m\/d\)|\(m\/f\/d\)|\(all genders\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function summarize(text: string, max = 420): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (lastStop > max * 0.5 ? cut.slice(0, lastStop + 1) : cut.replace(/\s+\S*$/, '')) + ' …';
}

const STOP = new Set(
  'a an the and or for to of in on with at by from as is are be we you our your this that will can job role team work intern internship'.split(
    ' ',
  ),
);

export function tokenize(text: string): string[] {
  return normalizeForKey(text)
    .split(' ')
    .filter((t) => t.length > 2 && !STOP.has(t));
}

/** Jaccard similarity of word sets (0..1). */
export function jaccard(a: string, b: string): number {
  const A = new Set(tokenize(a).slice(0, 400));
  const B = new Set(tokenize(b).slice(0, 400));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Strips tracking params and fragments so the same posting maps to one URL. */
export function canonicalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|ref$|ref_|source$|src$|gh_src$|lever-source|trk|refId|trackingId)/i.test(p)) u.searchParams.delete(p);
    }
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    let s = u.toString();
    if (s.endsWith('/')) s = s.slice(0, -1);
    return s;
  } catch {
    return raw;
  }
}

export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
