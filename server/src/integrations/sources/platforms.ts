/**
 * Aggregators report where a listing came from in different ways ("LinkedIn",
 * "via LinkedIn", "in.linkedin.com", "Indeed Jobs"). This turns those into one
 * readable platform name, so "via" attribution is consistent across sources.
 */
const KNOWN: [RegExp, string][] = [
  [/linkedin/i, 'LinkedIn'],
  [/indeed/i, 'Indeed'],
  [/glassdoor/i, 'Glassdoor'],
  [/internshala/i, 'Internshala'],
  [/wellfound|angel\.?list/i, 'Wellfound'],
  [/welcome\s*to\s*the\s*jungle|welcometothejungle|\bwttj\b/i, 'Welcome to the Jungle'],
  [/startup\.jobs/i, 'Startup.jobs'],
  [/hiring\.?cafe/i, 'HiringCafe'],
  [/workatastartup|work at a startup|ycombinator|y combinator/i, 'Y Combinator'],
  [/handshake/i, 'Handshake'],
  [/naukri/i, 'Naukri'],
  [/foundit|monster/i, 'foundit'],
  [/ziprecruiter/i, 'ZipRecruiter'],
];

export function platformName(raw: string | undefined | null): string | undefined {
  const s = (raw ?? '').replace(/^via\s+/i, '').trim();
  if (!s) return undefined;
  for (const [re, name] of KNOWN) if (re.test(s)) return name;
  // A bare domain such as "careers.example.com": keep it readable without "www.".
  return s.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '').slice(0, 60);
}
