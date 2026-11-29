import type { SearchQuery } from '../integrations/sources/types.js';
import { uniq } from '../utils/text.js';

/** Role -> core search terms. Used to expand titles into variations. */
const ROLE_FAMILIES: { match: RegExp; core: string[]; variants: string[] }[] = [
  {
    match: /mern/i,
    core: ['mern', 'full stack', 'fullstack', 'full-stack', 'react', 'node'],
    variants: ['MERN Developer Intern', 'Full Stack Developer Intern', 'React Developer Intern', 'Node.js Developer Intern', 'Junior Full Stack Developer'],
  },
  {
    match: /full[- ]?stack/i,
    core: ['full stack', 'fullstack', 'full-stack'],
    variants: ['Full Stack Developer Intern', 'Full Stack Intern', 'Junior Full Stack Developer', 'Software Development Intern'],
  },
  {
    match: /front[- ]?end|react|ui developer/i,
    core: ['frontend', 'front end', 'front-end', 'react', 'ui developer'],
    variants: ['Frontend Developer Intern', 'React Developer Intern', 'Junior Frontend Developer'],
  },
  {
    match: /back[- ]?end/i,
    core: ['backend', 'back end', 'back-end', 'node', 'api'],
    variants: ['Backend Developer Intern', 'Backend Engineering Intern', 'Junior Backend Developer', 'Node.js Developer Intern'],
  },
  {
    match: /software (engineer|developer|development)|sde|swe/i,
    core: ['software engineer', 'software developer', 'software development', 'sde', 'swe', 'developer'],
    variants: ['Software Engineer Intern', 'Software Development Intern', 'Junior Software Engineer', 'SDE Intern'],
  },
  {
    match: /web developer|web development/i,
    core: ['web developer', 'web development', 'web engineer'],
    variants: ['Web Developer Intern', 'Web Development Intern', 'Junior Web Developer'],
  },
  {
    match: /ai|ml|machine learning|artificial intelligence|deep learning/i,
    core: ['machine learning', 'ml ', 'ai ', 'artificial intelligence', 'deep learning', 'data scien', 'ai/ml', 'ml engineer', 'llm'],
    variants: ['Machine Learning Intern', 'AI/ML Intern', 'AI Engineer Intern', 'Junior Machine Learning Engineer'],
  },
  {
    match: /data analy|business analy|analytics/i,
    core: ['data analyst', 'data analytics', 'business analyst', 'analytics', 'bi analyst'],
    variants: ['Data Analyst Intern', 'Data Analytics Intern', 'Business Analyst Intern', 'Junior Data Analyst'],
  },
  {
    match: /data scien/i,
    core: ['data scien', 'machine learning'],
    variants: ['Data Science Intern', 'Data Scientist Intern', 'Junior Data Scientist'],
  },
  { match: /python/i, core: ['python', 'django', 'flask'], variants: ['Python Developer Intern', 'Python Intern', 'Junior Python Developer'] },
  { match: /java\b(?!script)/i, core: ['java ', 'java developer', 'spring'], variants: ['Java Developer Intern', 'Java Intern', 'Junior Java Developer'] },
  { match: /devops|sre|cloud|platform/i, core: ['devops', 'sre', 'site reliability', 'cloud', 'platform engineer', 'infrastructure'], variants: ['DevOps Intern', 'Cloud Engineering Intern', 'Junior DevOps Engineer'] },
  { match: /ui\/ux|ux|ui designer|product design/i, core: ['ui/ux', 'ux', 'ui designer', 'product designer', 'ui/ux designer', 'design intern'], variants: ['UI/UX Designer Intern', 'Product Design Intern', 'UX Design Intern'] },
  { match: /mobile|android|ios|flutter|react native/i, core: ['mobile', 'android', 'ios', 'flutter', 'react native'], variants: ['Mobile Developer Intern', 'Android Developer Intern', 'Flutter Developer Intern'] },
];

const FILLER = /\b(intern(ship)?s?|trainee|junior|jr|graduate|entry level|developer|engineer|engineering|role|position)\b/gi;

export function coreOfRole(role: string): string {
  return role.replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
}

/** Words that say "internship" or seniority, which providers search for separately. */
const LEVEL_WORDS = /\b(intern(ship)?s?|trainee|junior|jr|graduate|entry level|role|position)\b/gi;

/**
 * The phrase sent to search APIs and search links: the role without
 * "intern"/"junior", but with "developer"/"engineer" kept, so
 * "Software Engineer Intern" searches for "Software Engineer", not "Software".
 */
export function searchPhraseOfRole(role: string): string {
  return role.replace(LEVEL_WORDS, ' ').replace(/[()[\],]/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface QueryInput {
  roles: string[];
  skills: string[];
  countries: string[];
  cities: string[];
  workModes: string[];
  remoteWorldwide: boolean;
  internshipTypes: string[];
  experienceLevels: string[];
  datePostedWithinDays: number;
}

/** Builds the search plan sent to every adapter from the CV + preferences. */
export function buildSearchQuery(input: QueryInput): SearchQuery {
  const roles = input.roles.length ? input.roles : ['Software Engineer Intern'];
  const titleTerms: string[] = [];
  const variants: string[] = [];
  const queries: string[] = [];

  for (const role of roles) {
    const core = coreOfRole(role);
    if (core) titleTerms.push(core.toLowerCase());
    const phrase = searchPhraseOfRole(role) || core;
    if (phrase) queries.push(phrase);
    for (const fam of ROLE_FAMILIES) {
      if (fam.match.test(role)) {
        titleTerms.push(...fam.core);
        variants.push(...fam.variants);
      }
    }
    variants.push(role);
  }

  // Top skills become extra search phrases (e.g. "react", "node.js").
  const skills = input.skills.slice(0, 12);
  const skillTerms = uniq(skills.map((s) => s.toLowerCase().replace(/\.js$/, '')).filter((s) => s.length > 1));
  for (const s of skills.slice(0, 2)) queries.push(s);

  const internshipFocus =
    input.internshipTypes.includes('internship') || input.experienceLevels.includes('internship') || roles.some((r) => /intern/i.test(r));

  return {
    roles,
    variants: uniq(variants),
    queries: uniq(queries.map((s) => s.trim()).filter(Boolean)).slice(0, 6),
    titleTerms: uniq(titleTerms.map((t) => t.toLowerCase()).filter((t) => t.trim().length > 1)),
    skillTerms,
    countries: uniq(input.countries.filter((c) => c && c !== 'Remote Worldwide')),
    cities: uniq(input.cities.filter(Boolean)),
    remote: input.workModes.some((m) => m === 'remote' || m === 'wfh' || m === 'flexible') || input.remoteWorldwide,
    internshipFocus,
    postedWithinDays: input.datePostedWithinDays,
    rolesFromUser: input.roles.length > 0,
  };
}
