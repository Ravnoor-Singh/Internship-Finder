import pLimit from 'p-limit';
import { searchPhraseOfRole } from '../../services/queryBuilder.js';
import { UpstreamError } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import type { SearchQuery, SourceContext } from './types.js';

/**
 * Decides which role x location searches a provider runs for one user search.
 * Every selected role and country is considered. When there are more
 * combinations than the provider's request budget allows, the plan spreads the
 * budget across roles and countries (rather than taking the first role or the
 * first country only) and lists what was left out, so it can be reported.
 */

export interface PlannedSearch {
  phrase: string;
  location?: string;
}

export interface SearchPlan {
  items: PlannedSearch[];
  /** Human-readable "role · country" pairs left out because of the budget. */
  skipped: string[];
}

const label = (p: PlannedSearch) => (p.location ? `${p.phrase} · ${p.location}` : p.phrase);

/** A key that treats "Full-Stack Developer", "fullstack developer" and "Full Stack Developer" as the same. */
function phraseKey(s: string): string {
  return s.toLowerCase().replace(/[-_/]+/g, ' ').replace(/\bfull ?stack\b/g, 'full stack').replace(/\bfront ?end\b/g, 'frontend').replace(/\bback ?end\b/g, 'backend').replace(/\s+/g, ' ').trim();
}

/** The user's roles as search phrases ("Software Engineer Intern" -> "Software Engineer"), without near-duplicates. */
export function rolePhrases(q: SearchQuery): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const role of q.roles) {
    const phrase = searchPhraseOfRole(role);
    const key = phraseKey(phrase);
    if (!phrase || seen.has(key)) continue;
    seen.add(key);
    out.push(phrase);
  }
  // Older callers may only fill `queries`.
  if (!out.length && q.queries[0]) out.push(q.queries[0]);
  return out.length ? out : ['Software Engineer'];
}

/**
 * CV skills that make good internship searches, mapped to the role phrase
 * providers understand. Only these fixed phrases are ever sent to a provider:
 * never CV text, names, contact details or other personal data. Skills not
 * listed (soft skills, generic words, tools like Git) are not searched.
 */
const SKILL_PHRASES: [RegExp, string][] = [
  [/^react ?native$/, 'React Native Developer'],
  [/^(react|reactjs|react\.js)$/, 'React Developer'],
  [/^(next|nextjs|next\.js)$/, 'Next.js Developer'],
  [/^(angular|angularjs)$/, 'Angular Developer'],
  [/^(vue|vuejs|vue\.js)$/, 'Vue.js Developer'],
  [/^(node|nodejs|node\.js|express|expressjs|express\.js|nestjs)$/, 'Node.js Developer'],
  [/^(python|django|flask|fastapi)$/, 'Python Developer'],
  [/^(java|spring|spring boot)$/, 'Java Developer'],
  [/^(golang|go)$/, 'Go Developer'],
  [/^(c\+\+|cpp)$/, 'C++ Developer'],
  [/^(kotlin|android)$/, 'Android Developer'],
  [/^(swift|ios|swiftui)$/, 'iOS Developer'],
  [/^(flutter|dart)$/, 'Flutter Developer'],
  [/^(machine learning|deep learning|tensorflow|pytorch|scikit-learn|ml)$/, 'Machine Learning'],
  [/^(data science|pandas|numpy)$/, 'Data Science'],
  [/^(sql|power bi|tableau|excel)$/, 'Data Analyst'],
  [/^(aws|azure|gcp|docker|kubernetes|terraform)$/, 'Cloud DevOps'],
  [/^(figma|ui\/ux|ux|ui design)$/, 'UI/UX Design'],
  [/^(unity|unreal|unreal engine)$/, 'Game Developer'],
];

/** Search phrases derived from CV skills (most relevant first, at most `max`), never free CV text. */
export function skillPhrases(q: SearchQuery, max = 3): string[] {
  const skills = q.skillTerms.map((s) => s.toLowerCase().trim());
  const has = (re: RegExp) => skills.some((s) => re.test(s));
  const out: string[] = [];
  // React + Node/Express + MongoDB is a MERN profile: the most specific search.
  if (has(/^(react|reactjs|react\.js)$/) && has(/^(node|nodejs|node\.js|express|expressjs|express\.js)$/) && has(/^(mongodb|mongo|mongoose)$/)) out.push('MERN Stack Developer');
  for (const s of skills) {
    const hit = SKILL_PHRASES.find(([re]) => re.test(s));
    if (hit && !out.includes(hit[1])) out.push(hit[1]);
  }
  return out.slice(0, max);
}

/** The phrases a search uses: the user's roles first, CV-skill phrases after (or instead, when no role was chosen). */
export interface PhraseSet {
  primary: string[];
  secondary: string[];
}

export function searchPhrases(q: SearchQuery): PhraseSet {
  const skills = skillPhrases(q);
  if (q.rolesFromUser === false && skills.length) return { primary: skills, secondary: [] };
  const roles = rolePhrases(q);
  const seen = new Set(roles.map(phraseKey));
  return { primary: roles, secondary: skills.filter((p) => !seen.has(phraseKey(p))) };
}

/** All phrases of a set, roles first (for searches that do not depend on the country). */
export function allPhrases(set: PhraseSet): string[] {
  return [...set.primary, ...set.secondary];
}

/** The user's countries, without duplicates; `fallback` when none are selected. */
export function planLocations(q: SearchQuery, fallback?: string): (string | undefined)[] {
  const list = [...new Set(q.countries.map((c) => c.trim()).filter(Boolean))];
  return list.length ? list : [fallback];
}

/**
 * All role x location combinations, ordered so that any budget covers as many
 * different roles and countries as possible: each next search is the unused
 * combination whose role and country have been used least so far (ties keep
 * the user's order). Then cut to the budget; the rest is returned as skipped.
 */
export function planSearches(phrases: string[] | PhraseSet, locations: (string | undefined)[], budget: number): SearchPlan {
  if (!Array.isArray(phrases)) return planTiers(phrases, locations, budget);
  const ordered = orderCombinations(phrases, locations);
  const n = Math.max(0, budget);
  return { items: ordered.slice(0, n), skipped: ordered.slice(n).map(label) };
}

/**
 * Roles keep priority over CV skills: every role is searched (if the budget
 * allows) before skills get a share, and skills get about a third of the budget
 * at most. Unused budget on either side goes to the other.
 */
function planTiers(set: PhraseSet, locations: (string | undefined)[], budget: number): SearchPlan {
  const primary = orderCombinations(set.primary, locations);
  const secondary = orderCombinations(set.secondary, locations);
  const n = Math.max(0, budget);
  const reserve = secondary.length ? Math.max(1, Math.floor(n / 3)) : 0;
  let takePrimary = Math.min(primary.length, Math.max(n - reserve, Math.min(set.primary.length, n)));
  const takeSecondary = Math.min(secondary.length, n - takePrimary);
  takePrimary = Math.min(primary.length, n - takeSecondary);
  return {
    items: [...primary.slice(0, takePrimary), ...secondary.slice(0, takeSecondary)],
    skipped: [...primary.slice(takePrimary), ...secondary.slice(takeSecondary)].map(label),
  };
}

function orderCombinations(phrases: string[], locations: (string | undefined)[]): PlannedSearch[] {
  const remaining: { ri: number; li: number }[] = [];
  phrases.forEach((_, ri) => locations.forEach((_, li) => remaining.push({ ri, li })));
  const roleUses = phrases.map(() => 0);
  const locUses = locations.map(() => 0);
  const ordered: PlannedSearch[] = [];
  while (remaining.length) {
    let best = 0;
    for (let i = 1; i < remaining.length; i++) {
      const a = remaining[i];
      const b = remaining[best];
      const sa = roleUses[a.ri] + locUses[a.li];
      const sb = roleUses[b.ri] + locUses[b.li];
      if (sa < sb) best = i;
    }
    const [pick] = remaining.splice(best, 1);
    roleUses[pick.ri]++;
    locUses[pick.li]++;
    ordered.push({ phrase: phrases[pick.ri], location: locations[pick.li] });
  }
  return ordered;
}

/** Sends what a provider searched, left out and failed to the search record, when the caller listens. */
export function reportCoverage(
  ctx: SourceContext,
  plan: SearchPlan,
  extra: { unsupported?: string[]; skipped?: string[]; failed?: { query: string; reason: string }[] } = {},
) {
  ctx.report?.({
    searched: plan.items.map(label),
    skipped: [...plan.skipped, ...(extra.skipped ?? [])],
    unsupported: extra.unsupported ?? [],
    failed: extra.failed ?? [],
  });
}

export interface PlanRun<T> {
  results: T[];
  failed: { query: string; reason: string }[];
  /** The first provider failure, rethrown by `settle` when every query failed. */
  firstError?: UpstreamError;
}

/**
 * Runs independent provider queries (at most `concurrency` at once) so that one
 * failing query never discards the others: provider failures (rate limit,
 * timeout, bad answer...) are recorded per query, and the listings of every
 * query that worked are kept. A programming error is not a provider failure:
 * it is thrown, never turned into an empty result.
 */
export async function runPlan<Q, T>(
  source: string,
  queries: Q[],
  describe: (q: Q) => string,
  run: (q: Q) => Promise<T[]>,
  concurrency = 2,
): Promise<PlanRun<T>> {
  const limit = pLimit(Math.max(1, concurrency));
  const out: PlanRun<T> = { results: [], failed: [] };
  const settled = await Promise.allSettled(
    queries.map((q) =>
      limit(async () => {
        const started = Date.now();
        try {
          return await run(q);
        } catch (err) {
          if (err instanceof UpstreamError) {
            // Structured, key-free: which source and query, what kind of failure, how long it took.
            logger.warn(JSON.stringify({ event: 'source_query_failed', source, query: describe(q), kind: err.kind, durationMs: Date.now() - started }));
          }
          throw err;
        }
      }),
    ),
  );
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') out.results.push(...r.value);
    else if (r.reason instanceof UpstreamError) {
      out.failed.push({ query: describe(queries[i]), reason: r.reason.message });
      out.firstError ??= r.reason;
    } else throw r.reason;
  });
  return out;
}

/** The results of a run, or the provider's error when every query failed (nothing to show). */
export function settle<T>(run: PlanRun<T>, total: number): T[] {
  if (total > 0 && run.failed.length === total && run.firstError) throw run.firstError;
  return run.results;
}
