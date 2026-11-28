import { extractSkills, extractSoftSkills } from './skills.js';
import { tokenize, uniq } from '../utils/text.js';

export interface ResumeAnalysis {
  summary: string;
  skills: string[];
  softSkills: string[];
  education: { institution: string; degree: string; field: string; startYear: string; endYear: string; score: string }[];
  experience: { title: string; company: string; duration: string; description: string }[];
  projects: { name: string; description: string; technologies: string[] }[];
  qualifications: string[];
  keywords: string[];
  yearsOfExperience: number;
  analyzedBy: 'rules' | 'ai';
}

type SectionKey = 'summary' | 'education' | 'experience' | 'projects' | 'skills' | 'certifications' | 'achievements' | 'other';

const HEADINGS: Record<Exclude<SectionKey, 'other'>, RegExp> = {
  summary: /^(professional\s+)?(summary|profile|objective|career objective|about me|about)$/i,
  education: /^(education|academic(s| background| qualifications| details)?|educational (background|qualifications))$/i,
  experience: /^((work|professional|relevant)\s+)?(experience|employment( history)?|internships?|work history)$/i,
  projects: /^((academic|personal|key|major)\s+)?projects?$/i,
  skills: /^((technical|key|core)\s+)?(skills|technologies|tech stack|competencies|skills & tools|skills and tools)$/i,
  certifications: /^(certifications?|certificates?|courses|licenses? (and|&) certifications?|training)$/i,
  achievements: /^(achievements|awards|honou?rs|accomplishments|extra.?curricular( activities)?|positions of responsibility|activities)$/i,
};

function headingOf(line: string): SectionKey | null {
  const clean = line.replace(/[:•\-–—|_*#]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 45) return null;
  for (const [key, re] of Object.entries(HEADINGS)) if (re.test(clean)) return key as SectionKey;
  return null;
}

export function splitSections(text: string): Record<SectionKey, string[]> {
  const sections: Record<SectionKey, string[]> = {
    summary: [], education: [], experience: [], projects: [], skills: [], certifications: [], achievements: [], other: [],
  };
  let current: SectionKey = 'other';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const h = headingOf(line);
    if (h) {
      current = h;
      continue;
    }
    sections[current].push(line);
  }
  return sections;
}

/** Groups section lines into entries separated by blank lines or bullet-less "title" lines. */
function blocks(lines: string[]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  for (const l of lines) {
    if (!l) {
      if (cur.length) out.push(cur);
      cur = [];
      continue;
    }
    cur.push(l);
  }
  if (cur.length) out.push(cur);
  // If everything ended up in one giant block, split on lines that look like entry titles.
  if (out.length === 1 && out[0].length > 6) {
    const split: string[][] = [];
    let c: string[] = [];
    for (const l of out[0]) {
      const isBullet = /^[•\-–*▪●◦·]/.test(l);
      if (!isBullet && c.length && c.some((x) => /^[•\-–*▪●◦·]/.test(x))) {
        split.push(c);
        c = [];
      }
      c.push(l);
    }
    if (c.length) split.push(c);
    if (split.length > 1) return split;
  }
  return out;
}

const YEAR = /\b(19[89]\d|20[0-4]\d)\b/g;
const DEGREE =
  /\b(B\.?\s?Tech|B\.?\s?E\.?|B\.?\s?Sc|B\.?\s?S\.?|B\.?\s?C\.?A|BBA|B\.?\s?Com|M\.?\s?Tech|M\.?\s?E\.?|M\.?\s?Sc|M\.?\s?S\.?|M\.?\s?C\.?A|MBA|Ph\.?\s?D|Bachelor(?:'s)?(?: of [A-Za-z ]+)?|Master(?:'s)?(?: of [A-Za-z ]+)?|Diploma|Class (?:X|XII|10|12)(?:th)?|(?:10|12)th|Higher Secondary|Senior Secondary|Secondary School|High School|CBSE|ICSE)\b/i;
const INSTITUTION = /(University|College|Institute|School|Academy|IIT|NIT|IIIT|BITS|Vidyalaya|Polytechnic)/i;
const SCORE = /\b(CGPA|GPA|SGPA|Percentage|Grade)\s*[:\-]?\s*([0-9]+(?:\.[0-9]+)?\s*(?:\/\s*10|%|\/\s*4)?)|\b([0-9]{2}(?:\.[0-9]+)?\s*%)/i;

function parseEducation(lines: string[]) {
  const entries: ResumeAnalysis['education'] = [];
  for (const b of blocks(lines)) {
    const text = b.join(' ');
    if (!DEGREE.test(text) && !INSTITUTION.test(text)) continue;
    const years = text.match(YEAR) ?? [];
    const degree = text.match(DEGREE)?.[0] ?? '';
    const instLine = b.find((l) => INSTITUTION.test(l)) ?? '';
    const fieldMatch = text.match(/\b(?:in|of)\s+([A-Z][A-Za-z&\s]{3,60}?)(?=[,(|\n]|\s{2}|\s+\d|$)/);
    const score = text.match(SCORE);
    entries.push({
      institution: instLine.replace(YEAR, '').replace(/[–\-|,]+\s*$/, '').trim().slice(0, 150),
      degree: degree.trim(),
      field: fieldMatch?.[1]?.trim().slice(0, 80) ?? '',
      startYear: years.length > 1 ? (years[0] ?? '') : '',
      endYear: years.length ? (years[years.length - 1] ?? '') : '',
      score: (score?.[2] ?? score?.[3] ?? '').trim(),
    });
  }
  return entries.slice(0, 8);
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';
const DATE_RANGE = new RegExp(
  `((?:${MONTHS})[a-z]*\\.?\\s*\\d{4}|\\d{1,2}/\\d{4}|\\d{4})\\s*(?:-|–|—|to)\\s*((?:${MONTHS})[a-z]*\\.?\\s*\\d{4}|\\d{1,2}/\\d{4}|\\d{4}|present|current|now|ongoing)`,
  'i',
);

function toDate(s: string): Date | null {
  const t = s.toLowerCase().trim();
  if (/present|current|now|ongoing/.test(t)) return new Date();
  const m = t.match(new RegExp(`(${MONTHS})[a-z]*\\.?\\s*(\\d{4})`));
  if (m) {
    const idx = MONTHS.split('|').indexOf(m[1] === 'sept' ? 'sep' : m[1]);
    return new Date(Number(m[2]), Math.max(0, idx > 8 ? idx - 1 : idx), 1);
  }
  const n = t.match(/(\d{1,2})\/(\d{4})/);
  if (n) return new Date(Number(n[2]), Number(n[1]) - 1, 1);
  const y = t.match(/\d{4}/);
  return y ? new Date(Number(y[0]), 0, 1) : null;
}

function parseExperience(lines: string[]) {
  const entries: ResumeAnalysis['experience'] = [];
  let months = 0;
  for (const b of blocks(lines)) {
    const text = b.join('\n');
    const range = text.match(DATE_RANGE);
    const header = b.filter((l) => !/^[•\-–*▪●◦·]/.test(l)).slice(0, 2);
    let title = header[0] ?? '';
    let company = header[1] ?? '';
    const at = title.match(/^(.+?)\s+(?:at|@|-|–|\|)\s+(.+)$/);
    if (at) {
      title = at[1];
      company = at[2];
    }
    if (range) {
      const a = toDate(range[1]);
      const z = toDate(range[2]);
      if (a && z && z >= a) months += Math.min(120, (z.getFullYear() - a.getFullYear()) * 12 + z.getMonth() - a.getMonth() + 1);
    }
    entries.push({
      title: title.replace(DATE_RANGE, '').replace(/[|,–-]+\s*$/, '').trim().slice(0, 150),
      company: company.replace(DATE_RANGE, '').replace(/[|,–-]+\s*$/, '').trim().slice(0, 150),
      duration: range?.[0] ?? '',
      description: b
        .slice(header.length)
        .join('\n')
        .replace(/^[•\-–*▪●◦·]\s*/gm, '• ')
        .slice(0, 1500),
    });
  }
  return { entries: entries.filter((e) => e.title || e.description).slice(0, 10), years: Math.round((months / 12) * 10) / 10 };
}

function parseProjects(lines: string[]) {
  return blocks(lines)
    .map((b) => {
      const name = b[0].replace(/^[•\-–*▪●◦·]\s*/, '').split(/\s[|–-]\s/)[0].trim().slice(0, 120);
      const description = b
        .slice(1)
        .join('\n')
        .replace(/^[•\-–*▪●◦·]\s*/gm, '• ')
        .slice(0, 1500);
      return { name, description, technologies: extractSkills(b.join('\n')) };
    })
    .filter((p) => p.name.length > 1)
    .slice(0, 12);
}

function topKeywords(text: string, n = 25): string[] {
  const counts = new Map<string, number>();
  for (const t of tokenize(text)) {
    if (/^\d+$/.test(t)) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([t]) => t);
}

/** Rule-based CV analysis. Deterministic and runs without any external service. */
export function analyzeResume(text: string): ResumeAnalysis {
  const sections = splitSections(text);
  const skills = extractSkills(text);
  const exp = parseExperience(sections.experience);
  const summaryText = sections.summary.join(' ').trim();
  const qualifications = uniq(
    [...sections.certifications, ...sections.achievements]
      .map((l) => l.replace(/^[•\-–*▪●◦·]\s*/, '').trim())
      .filter((l) => l.length > 3),
  ).slice(0, 20);

  return {
    summary: (summaryText || sections.other.filter(Boolean).slice(0, 6).join(' ')).slice(0, 600),
    skills,
    softSkills: extractSoftSkills(text),
    education: parseEducation(sections.education.length ? sections.education : sections.other),
    experience: exp.entries,
    projects: parseProjects(sections.projects),
    qualifications,
    keywords: topKeywords(text),
    yearsOfExperience: exp.years,
    analyzedBy: 'rules',
  };
}
