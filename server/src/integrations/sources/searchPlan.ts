import { searchPhraseOfRole } from '../../services/queryBuilder.js';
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
export function planSearches(phrases: string[], locations: (string | undefined)[], budget: number): SearchPlan {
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
  const n = Math.max(0, budget);
  return { items: ordered.slice(0, n), skipped: ordered.slice(n).map(label) };
}

/** Sends what a provider searched and left out to the search record, when the caller listens. */
export function reportCoverage(
  ctx: SourceContext,
  plan: SearchPlan,
  extra: { unsupported?: string[]; skipped?: string[] } = {},
) {
  ctx.report?.({
    searched: plan.items.map(label),
    skipped: [...plan.skipped, ...(extra.skipped ?? [])],
    unsupported: extra.unsupported ?? [],
  });
}
