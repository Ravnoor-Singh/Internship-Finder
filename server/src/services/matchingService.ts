import { matchWeights, RELEVANT_THRESHOLD, type MatchWeights } from '../config/matching.js';
import { acceptsCountry, countryInEurope } from '../utils/geo.js';
import { looksLikeInternship, monthlyAmount, type Period } from '../utils/jobParse.js';
import { normalizeForKey, tokenize, uniq } from '../utils/text.js';
import { convertSync } from './fxService.js';
import { coreOfRole } from './queryBuilder.js';
import { buildSearchQuery } from './queryBuilder.js';

/** The subset of a Job the matcher needs (works with lean docs and plain objects). */
export interface MatchableJob {
  title: string;
  company: string;
  description?: string;
  location?: string;
  countries?: string[];
  workMode?: string;
  remoteScope?: string;
  remoteRegions?: string[];
  employmentType?: string;
  isInternship?: boolean;
  experienceLevel?: string;
  experienceText?: string;
  stipend?: { min?: number | null; max?: number | null; currency?: string | null; period?: string | null; disclosed?: boolean | null; unpaid?: boolean | null } | null;
  skills?: string[];
  tags?: string[];
  postedAt?: Date | null;
  deadline?: Date | null;
}

export interface MatchProfile {
  skills: string[];
  keywords: string[];
  yearsOfExperience: number;
}

export interface MatchPreferences {
  roles: string[];
  stipend: { min: number; max: number; currency: string; paidOnly: boolean; includeUnpaid: boolean; includeUndisclosed: boolean };
  workModes: string[];
  remoteWorldwide: boolean;
  remoteEligibility: 'india' | 'anywhere';
  homeCountry: string;
  locations: { country: string; city?: string }[];
  experienceLevels: string[];
  requiredSkills: string[];
  excludedKeywords: string[];
  datePostedWithinDays: number;
  needsVisaSponsorship: boolean;
  internshipTypes: string[];
}

export interface ComponentScore {
  score: number; // 0..1
  weight: number;
  note: string;
}

export interface MatchResult {
  score: number;
  /** Multiplier (0..1) applied when the role is above the candidate's level. */
  eligibilityFactor: number;
  breakdown: Record<keyof MatchWeights, ComponentScore>;
  reasons: string[];
  issues: string[];
  matchingSkills: string[];
  missingSkills: string[];
  matchedRoles: string[];
  hardFiltered: boolean;
  relevant: boolean;
  stipendMonthly?: number;
}

const fmt = (n: number, c: string) => `${c} ${Math.round(n).toLocaleString('en-US')}`;

function scoreTitle(job: MatchableJob, prefs: MatchPreferences) {
  const title = job.title.toLowerCase();
  const titleTokens = new Set(tokenize(job.title));
  let best = 0;
  let bestRole = '';
  const matchedRoles: string[] = [];
  const q = buildSearchQuery({
    roles: prefs.roles,
    skills: [],
    countries: [],
    cities: [],
    workModes: [],
    remoteWorldwide: false,
    internshipTypes: [],
    experienceLevels: [],
    datePostedWithinDays: 0,
  });
  for (const role of prefs.roles) {
    const core = coreOfRole(role).toLowerCase();
    let s = 0;
    if (core && title.includes(core)) s = 1;
    else {
      const single = buildSearchQuery({ ...emptyQueryInput, roles: [role] });
      if (single.titleTerms.some((t) => t !== core && title.includes(t))) s = 0.8;
      else {
        const coreTokens = tokenize(core);
        const hits = coreTokens.filter((t) => titleTokens.has(t)).length;
        s = coreTokens.length ? (hits / coreTokens.length) * 0.7 : 0;
      }
    }
    if (s >= 0.6) matchedRoles.push(role);
    if (s > best) {
      best = s;
      bestRole = role;
    }
  }
  if (!prefs.roles.length) {
    best = q.titleTerms.some((t) => title.includes(t)) ? 0.7 : 0.3;
  }
  return {
    score: best,
    matchedRoles,
    note: best >= 0.8 ? `The role matches your preference "${bestRole}".` : best >= 0.5 ? `The title is related to "${bestRole}".` : 'The title is not close to your preferred roles.',
  };
}

const emptyQueryInput = {
  roles: [] as string[],
  skills: [] as string[],
  countries: [] as string[],
  cities: [] as string[],
  workModes: [] as string[],
  remoteWorldwide: false,
  internshipTypes: [] as string[],
  experienceLevels: [] as string[],
  datePostedWithinDays: 0,
};

function scoreStipend(job: MatchableJob, prefs: MatchPreferences, issues: string[], hard: { v: boolean }) {
  const st = job.stipend ?? {};
  const want = prefs.stipend;
  if (st.unpaid) {
    if (want.paidOnly || !want.includeUnpaid) {
      hard.v = true;
      issues.push('This internship is unpaid, and you asked for paid internships only.');
    }
    return { score: 0.2, monthly: 0, note: 'Unpaid.' };
  }
  const amount = st.max ?? st.min;
  if (!st.disclosed || !amount || !st.currency) {
    if (!want.includeUndisclosed) {
      hard.v = true;
      issues.push('The stipend is not disclosed, and you chose to hide undisclosed stipends.');
    }
    return { score: 0.5, monthly: undefined, note: 'Stipend not disclosed.' };
  }
  const period = (st.period ?? 'unknown') as Period;
  const lowM = monthlyAmount(st.min ?? amount, period);
  const highM = monthlyAmount(st.max ?? amount, period);
  if (lowM === undefined || highM === undefined) return { score: 0.5, monthly: undefined, note: 'Pay period unclear.' };
  const low = convertSync(lowM, st.currency, want.currency);
  const high = convertSync(highM, st.currency, want.currency);
  if (low === undefined || high === undefined) {
    return { score: 0.5, monthly: undefined, note: `Paid in ${st.currency}; no reliable exchange rate to compare with ${want.currency}.` };
  }
  if (want.min > 0 && high < want.min) {
    issues.push(`Pay (about ${fmt(high, want.currency)}/month) is below your minimum of ${fmt(want.min, want.currency)}.`);
    return { score: Math.max(0, (high / want.min) * 0.6), monthly: high, note: 'Below your minimum stipend.' };
  }
  if (want.max > 0 && low > want.max) {
    return { score: 0.9, monthly: high, note: `Pays above your stated maximum (about ${fmt(low, want.currency)}/month).` };
  }
  return { score: 1, monthly: high, note: `The stipend (about ${fmt(high, want.currency)}/month) fits your range.` };
}

function wantsRemote(prefs: MatchPreferences) {
  return prefs.workModes.some((m) => m === 'remote' || m === 'wfh' || m === 'flexible') || prefs.remoteWorldwide;
}

function scoreWorkModeAndLocation(job: MatchableJob, prefs: MatchPreferences, issues: string[], hard: { v: boolean }) {
  const mode = job.workMode ?? 'unknown';
  const flexible = prefs.workModes.includes('flexible');
  const jobGeo = { countries: job.countries ?? [], remoteRegions: job.remoteRegions ?? [], remoteScope: job.remoteScope ?? 'unknown' };
  const prefCountries = prefs.locations.map((l) => l.country).filter((c) => c && c !== 'Remote Worldwide');
  const prefCities = prefs.locations.map((l) => (l.city ?? '').toLowerCase()).filter(Boolean);
  const otherEurope = prefCountries.includes('Other European countries');

  let modeScore = 0.5;
  let modeNote = 'Work mode not stated.';
  let locScore = 0.5;
  let locNote = 'Location not stated.';

  if (mode === 'remote') {
    if (wantsRemote(prefs)) {
      modeScore = 1;
      modeNote = 'The position supports remote work.';
    } else {
      modeScore = 0;
      modeNote = 'Remote role, but you did not select remote work.';
      hard.v = true;
      issues.push('This is a remote role, but remote is not in your work-mode preferences.');
    }
    // Remote eligibility
    const home = prefs.homeCountry || 'India';
    const forHome = acceptsCountry(home, jobGeo);
    const forAny = [home, ...prefCountries].map((c) => acceptsCountry(c, jobGeo));
    if (prefs.remoteEligibility === 'india') {
      if (forHome === true) {
        locScore = 1;
        locNote = jobGeo.remoteScope === 'worldwide' ? 'Open to applicants worldwide.' : `Accepts remote applicants from ${home}.`;
      } else if (forHome === 'unknown') {
        locScore = 0.6;
        locNote = 'Remote location restrictions are not stated.';
        issues.push(`It is not clear whether applicants based in ${home} are accepted.`);
      } else {
        locScore = 0;
        locNote = `Remote only for ${[...jobGeo.countries, ...jobGeo.remoteRegions].join(', ') || 'other regions'}.`;
        hard.v = true;
        issues.push(`Remote role limited to ${[...jobGeo.countries, ...jobGeo.remoteRegions].join(', ')}; you require roles open to ${home}.`);
      }
    } else if (forAny.includes(true) || (prefs.remoteWorldwide && jobGeo.remoteScope === 'worldwide')) {
      locScore = 1;
      locNote = jobGeo.remoteScope === 'worldwide' ? 'Open to applicants worldwide.' : 'Remote within your preferred locations.';
    } else if (forAny.every((x) => x === 'unknown')) {
      locScore = 0.6;
      locNote = 'Remote location restrictions are not stated.';
    } else {
      locScore = 0.4;
      locNote = `Remote for ${[...jobGeo.countries, ...jobGeo.remoteRegions].join(', ')}.`;
      issues.push(`Remote role limited to ${[...jobGeo.countries, ...jobGeo.remoteRegions].join(', ')}.`);
    }
  } else if (mode === 'hybrid' || mode === 'onsite') {
    const ok = flexible || prefs.workModes.includes(mode);
    modeScore = ok ? 1 : 0;
    modeNote = ok ? `${mode === 'hybrid' ? 'Hybrid' : 'On-site'} work matches your preference.` : `${mode === 'hybrid' ? 'Hybrid' : 'On-site'} role, which you did not select.`;
    if (!ok) {
      hard.v = true;
      issues.push(`This is a ${mode === 'hybrid' ? 'hybrid' : 'on-site'} role, which is not in your work-mode preferences.`);
    }
    const countries = jobGeo.countries;
    if (!countries.length) {
      locScore = 0.5;
      locNote = `Location: ${job.location || 'not stated'}.`;
    } else {
      const inPref = countries.some((c) => prefCountries.includes(c) || (otherEurope && countryInEurope(c)));
      const cityHit = prefCities.length && prefCities.some((c) => (job.location ?? '').toLowerCase().includes(c));
      if (inPref) {
        locScore = cityHit || !prefCities.length ? 1 : 0.85;
        locNote = `Located in ${job.location || countries.join(', ')}, one of your preferred locations.`;
      } else {
        locScore = 0;
        locNote = `Located in ${countries.join(', ')}, outside your preferred locations.`;
        hard.v = true;
        issues.push(`Located in ${countries.join(', ')}, which is outside your preferred locations.`);
      }
    }
  }
  return { modeScore, modeNote, locScore, locNote };
}

function scoreExperience(job: MatchableJob, prefs: MatchPreferences, profile: MatchProfile, issues: string[]) {
  const lvl = job.experienceLevel ?? 'unknown';
  const wanted = new Set(prefs.experienceLevels.length ? prefs.experienceLevels : ['internship', 'entry']);
  let score = 0.6;
  let note = 'Experience level not stated.';
  if (lvl === 'internship') {
    score = wanted.has('internship') ? 1 : 0.7;
    note = 'Internship-level role.';
  } else if (lvl === 'entry') {
    score = wanted.has('entry') || wanted.has('junior') ? 1 : 0.7;
    note = 'Entry-level role.';
  } else if (lvl === 'mid') {
    score = wanted.has('mid') ? 1 : 0.3;
    note = 'Mid-level role.';
    if (!wanted.has('mid')) issues.push('This looks like a mid-level role that may need prior work experience.');
  } else if (lvl === 'senior') {
    score = 0;
    note = 'Senior role.';
    issues.push('This is a senior role and usually needs several years of experience.');
  }
  const years = job.experienceText?.match(/(\d+)/);
  if (years && Number(years[1]) > Math.max(1, profile.yearsOfExperience + 1)) {
    score = Math.min(score, 0.3);
    issues.push(`Asks for ${job.experienceText}; your CV shows about ${profile.yearsOfExperience} year(s).`);
  }
  return { score, note };
}

function scoreType(job: MatchableJob, prefs: MatchPreferences) {
  const wanted = prefs.internshipTypes.length ? prefs.internshipTypes : ['internship'];
  const type = job.isInternship ? 'internship' : job.employmentType ?? 'unknown';
  if (type === 'unknown') return { score: 0.5, note: 'Employment type not stated.' };
  if (wanted.includes(type)) return { score: 1, note: `${type === 'internship' ? 'An internship' : `A ${type} role`}, as you wanted.` };
  if (wanted.includes('internship') && (job.experienceLevel === 'entry')) return { score: 0.5, note: `A ${type} entry-level role, not an internship.` };
  return { score: 0.2, note: `A ${type} role, not one of your selected types.` };
}

/** Returns why a non-internship role is outside the user's chosen levels/types, or null when it fits. */
export function internshipFocusGate(job: MatchableJob, prefs: MatchPreferences): string | null {
  if (job.isInternship || looksLikeInternship(job.title)) return null;
  const levels = new Set(prefs.experienceLevels.length ? prefs.experienceLevels : ['internship', 'entry']);
  const types = new Set(prefs.internshipTypes.length ? prefs.internshipTypes : ['internship']);
  const wantsMid = levels.has('mid');
  const level = job.experienceLevel ?? 'unknown';
  if (level === 'senior' && !wantsMid) return 'Senior role – hidden because you are looking for internship or entry-level roles.';
  if (level === 'mid' && !wantsMid) return 'Mid-level role – hidden because you did not select mid-level experience.';
  const years = Number(job.experienceText?.match(/(\d+)/)?.[1] ?? 0);
  if (years >= 3 && !wantsMid) return `Asks for ${job.experienceText} – hidden because you are looking for internship or entry-level roles.`;
  if (level === 'entry' && (levels.has('entry') || levels.has('junior'))) return null;
  const type = job.employmentType ?? 'unknown';
  if (type !== 'unknown' && type !== 'internship' && types.has(type)) return null;
  if (types.size === 1 && types.has('internship')) {
    return `Not an internship${type !== 'unknown' ? ` (${type})` : ''} – hidden because you selected internships only. Add other employment types in Preferences to include it.`;
  }
  return null;
}

export function matchJob(job: MatchableJob, profile: MatchProfile, prefs: MatchPreferences, weights: MatchWeights = matchWeights): MatchResult {
  const issues: string[] = [];
  const reasons: string[] = [];
  const hard = { v: false };
  const text = `${job.title}\n${job.description ?? ''}`.toLowerCase();

  // Excluded keywords are a hard filter.
  for (const kw of prefs.excludedKeywords) {
    const k = kw.trim().toLowerCase();
    if (k && new RegExp(`(?<![a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(text)) {
      hard.v = true;
      issues.push(`Contains your excluded keyword "${kw}".`);
    }
  }
  if (job.deadline && new Date(job.deadline).getTime() < Date.now()) {
    hard.v = true;
    issues.push('The application deadline has passed.');
  }

  // Skills
  const userSkills = uniq([...profile.skills, ...prefs.requiredSkills]);
  const userSet = new Set(userSkills.map((s) => s.toLowerCase()));
  const jobSkills = job.skills ?? [];
  const matchingSkills = jobSkills.filter((s) => userSet.has(s.toLowerCase()));
  const missingSkills = jobSkills.filter((s) => !userSet.has(s.toLowerCase())).slice(0, 10);
  let skillScore = 0.5;
  let skillNote = 'The listing does not name specific skills.';
  if (jobSkills.length) {
    skillScore = Math.min(1, matchingSkills.length / Math.min(jobSkills.length, 6));
    skillNote = matchingSkills.length
      ? `${matchingSkills.length} of ${jobSkills.length} required skills are in your CV.`
      : 'None of the listed skills appear in your CV.';
  }
  if (prefs.requiredSkills.length) {
    const jobSkillSet = new Set(jobSkills.map((s) => s.toLowerCase()));
    const hits = prefs.requiredSkills.filter((s) => jobSkillSet.has(s.toLowerCase()) || text.includes(s.toLowerCase()));
    if (!hits.length) issues.push(`Does not mention your required skills (${prefs.requiredSkills.slice(0, 4).join(', ')}).`);
  }

  // CV keyword similarity
  const kwPool = uniq([...profile.keywords, ...profile.skills.map((s) => normalizeForKey(s))]).filter((k) => k.length > 2);
  const kwHits = kwPool.filter((k) => text.includes(k.toLowerCase())).length;
  const kwScore = kwPool.length ? Math.min(1, kwHits / Math.min(8, kwPool.length)) : 0.5;

  const title = scoreTitle(job, prefs);
  const stipend = scoreStipend(job, prefs, issues, hard);
  const ml = scoreWorkModeAndLocation(job, prefs, issues, hard);
  const exp = scoreExperience(job, prefs, profile, issues);
  const type = scoreType(job, prefs);

  // Visa / work authorisation signals.
  const foreign = (job.countries ?? []).length > 0 && !(job.countries ?? []).includes(prefs.homeCountry) && job.workMode !== 'remote';
  const noSponsor =
    /(no|not|unable to|cannot|won't|will not)\s+(offer\s+|provide\s+)?(visa\s+)?sponsor/i.test(text) ||
    (job.tags ?? []).some((t) => /sponsorship:(does not offer|u\.s\. citizenship)/i.test(t));
  if (prefs.needsVisaSponsorship && foreign && noSponsor) issues.push('The employer says it does not sponsor visas.');
  if ((job.tags ?? []).some((t) => /citizenship is required/i.test(t))) issues.push('Citizenship is required for this role.');

  const breakdown: MatchResult['breakdown'] = {
    title: { score: title.score, weight: weights.title, note: title.note },
    skills: { score: skillScore, weight: weights.skills, note: skillNote },
    keywords: { score: kwScore, weight: weights.keywords, note: `${kwHits} keywords from your CV appear in the description.` },
    stipend: { score: stipend.score, weight: weights.stipend, note: stipend.note },
    workMode: { score: ml.modeScore, weight: weights.workMode, note: ml.modeNote },
    location: { score: ml.locScore, weight: weights.location, note: ml.locNote },
    experience: { score: exp.score, weight: weights.experience, note: exp.note },
    type: { score: type.score, weight: weights.type, note: type.note },
  };
  // Internship focus: senior, mid-level and full-time roles are hidden unless
  // the user explicitly chose those experience levels or employment types.
  // They stay visible under "All" with the reason shown.
  const focus = internshipFocusGate(job, prefs);
  if (focus) {
    hard.v = true;
    issues.push(focus);
  }

  let score = 0;
  for (const c of Object.values(breakdown)) score += c.score * c.weight;
  // Seniority is an eligibility gate, not just one factor: a senior role is a
  // poor match for a student even when the title and skills line up.
  const wantedLevels = new Set(prefs.experienceLevels.length ? prefs.experienceLevels : ['internship', 'entry']);
  let eligibility = 1;
  if (job.experienceLevel === 'senior' && !wantedLevels.has('mid')) eligibility = 0.55;
  else if (job.experienceLevel === 'mid' && !wantedLevels.has('mid')) eligibility = 0.8;
  else if (exp.score <= 0.3) eligibility = 0.85;
  score = Math.round(Math.max(0, Math.min(1, score * eligibility)) * 100);

  // Human-readable reasons (positive signals only).
  if (matchingSkills.length) reasons.push(`${matchingSkills.slice(0, 4).join(', ')} ${matchingSkills.length === 1 ? 'is' : 'are'} present in your CV.`);
  if (matchingSkills.length > 4) reasons.push(`${matchingSkills.length - 4} more of the required skills also match.`);
  if (title.score >= 0.8) reasons.push(title.note);
  if (stipend.score >= 0.9) reasons.push(stipend.note);
  if (ml.modeScore >= 1) reasons.push(ml.modeNote);
  if (ml.locScore >= 0.85) reasons.push(ml.locNote);
  if (type.score >= 1 && job.isInternship) reasons.push('It is an internship.');
  if (exp.score >= 1 && !job.isInternship) reasons.push(`${exp.note.replace('.', '')} suits your experience.`);

  const relevant = !hard.v && score >= RELEVANT_THRESHOLD && (title.score >= 0.5 || skillScore >= 0.5);

  return {
    score,
    eligibilityFactor: eligibility,
    breakdown,
    reasons: uniq(reasons),
    issues: uniq(issues),
    matchingSkills,
    missingSkills,
    matchedRoles: title.matchedRoles,
    hardFiltered: hard.v,
    relevant,
    stipendMonthly: stipend.monthly === undefined ? undefined : Math.round(stipend.monthly),
  };
}
