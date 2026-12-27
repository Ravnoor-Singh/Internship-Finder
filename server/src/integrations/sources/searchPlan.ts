import { searchPhraseOfRole } from '../../services/queryBuilder.js';
import type { SearchQuery } from './types.js';

/**
 * The search phrases a provider is asked for: the user's roles first, then
 * phrases derived from CV skills. Only these fixed phrases ever leave the app.
 */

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
