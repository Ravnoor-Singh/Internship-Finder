import { describe, expect, it, beforeEach } from 'vitest';
import { extractSkills, canonicalSkill } from '../src/services/skills.js';
import { analyzeResume } from '../src/services/resumeAnalyzer.js';
import { parseLocation, acceptsCountry } from '../src/utils/geo.js';
import { parseStipend, looksLikeInternship, inferExperienceLevel, inferWorkMode } from '../src/utils/jobParse.js';
import { matchJob, type MatchPreferences, type MatchProfile, type MatchableJob } from '../src/services/matchingService.js';
import { buildSearchQuery, searchPhraseOfRole } from '../src/services/queryBuilder.js';
import { setRatesForTest } from '../src/services/fxService.js';
import { computeNextRun } from '../src/services/scheduler.js';
import { canonicalizeUrl } from '../src/utils/text.js';
import { detectKind } from '../src/services/resumeParser.js';
import { isPrivateIp } from '../src/utils/http.js';
import { SAMPLE_CV } from './helpers.js';

describe('skills extraction', () => {
  it('finds canonical skills with precise boundaries', () => {
    const s = extractSkills('Skilled in JavaScript, Java, C++, Node.js, React.js, MongoDB and REST APIs. Also C, Go.');
    expect(s).toEqual(expect.arrayContaining(['JavaScript', 'Java', 'C++', 'Node.js', 'React', 'MongoDB', 'REST APIs', 'C', 'Go']));
  });
  it('does not confuse Java with JavaScript or "go" with Go', () => {
    expect(extractSkills('We use JavaScript daily')).not.toContain('Java');
    expect(extractSkills('Ready to go the extra mile')).not.toContain('Go');
    expect(extractSkills('the rest of the team in spring 2027')).not.toContain('REST APIs');
  });
  it('maps aliases to canonical names', () => {
    expect(canonicalSkill('reactjs')).toBe('React');
    expect(canonicalSkill('Mongo')).toBe('MongoDB');
    expect(canonicalSkill('Something Custom')).toBe('Something Custom');
  });
});

describe('resume analyzer', () => {
  const a = analyzeResume(SAMPLE_CV);
  it('extracts technical skills', () => {
    expect(a.skills).toEqual(expect.arrayContaining(['React', 'Node.js', 'Express', 'MongoDB', 'TypeScript', 'Python', 'C++', 'SQL', 'Git', 'GitHub', 'HTML', 'CSS']));
  });
  it('extracts education, experience, projects and qualifications', () => {
    expect(a.education[0]).toMatchObject({ degree: expect.stringMatching(/B\.Tech/), endYear: '2026' });
    expect(a.education[0].institution).toMatch(/Punjab Engineering College/);
    expect(a.education[0].score).toMatch(/8\.6/);
    expect(a.experience[0].title).toMatch(/Web Development Intern/);
    expect(a.experience[0].company).toMatch(/PixelCraft/);
    expect(a.yearsOfExperience).toBeGreaterThan(0);
    expect(a.projects.map((p) => p.name)).toEqual(expect.arrayContaining(['Campus Marketplace', 'DevBoard']));
    expect(a.projects.find((p) => p.name === 'DevBoard')?.technologies).toEqual(expect.arrayContaining(['TypeScript', 'Next.js', 'PostgreSQL']));
    expect(a.qualifications[0]).toMatch(/Meta Front-End/);
    expect(a.summary).toMatch(/MERN/);
  });
});

describe('file signature detection', () => {
  it('detects real file types, not names', () => {
    expect(detectKind(Buffer.from('%PDF-1.7 rest'))).toBe('pdf');
    expect(detectKind(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))).toBe('docx');
    expect(detectKind(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]))).toBe('doc');
    expect(detectKind(Buffer.from('hello world, not a cv'))).toBeNull();
  });
});

describe('location parsing', () => {
  it('detects countries, US states and regions', () => {
    expect(parseLocation('Bengaluru, Karnataka').countries).toContain('India');
    expect(parseLocation('Freeport, ME').countries).toContain('United States');
    expect(parseLocation('Toronto, ON').countries).toContain('Canada');
    expect(parseLocation('Europe, EMEA, Germany').regions).toEqual(expect.arrayContaining(['Europe', 'EMEA']));
    expect(parseLocation('Worldwide').worldwide).toBe(true);
  });
  it('places states and common abbreviations, without confusing look-alikes', () => {
    for (const t of ['SF', 'SF; NYC', 'LA', 'Florida', 'Maryland', 'Albuquerque, New Mexico', 'Washington']) expect(parseLocation(t).countries, t).toEqual(['United States']);
    for (const t of ['Madhya Pradesh, India', 'Zirakpur, Punjab', 'Karnataka']) expect(parseLocation(t).countries, t).toEqual(['India']);
    expect(parseLocation('Mexico City').countries).toEqual(['Mexico']);
    expect(parseLocation('La Paz').countries).toEqual([]);
    expect(parseLocation('Tbilisi, Georgia').countries).toEqual([]);
  });

  it('decides remote eligibility', () => {
    expect(acceptsCountry('India', { countries: [], remoteRegions: [], remoteScope: 'worldwide' })).toBe(true);
    expect(acceptsCountry('India', { countries: ['United States'], remoteRegions: [], remoteScope: 'restricted' })).toBe(false);
    expect(acceptsCountry('Germany', { countries: [], remoteRegions: ['Europe'], remoteScope: 'restricted' })).toBe(true);
    expect(acceptsCountry('India', { countries: [], remoteRegions: [], remoteScope: 'unknown' })).toBe('unknown');
  });
});

describe('job attribute parsing', () => {
  it('parses stipends', () => {
    expect(parseStipend('₹10,000 /month')).toMatchObject({ min: 10000, max: 10000, currency: 'INR', period: 'month', disclosed: true });
    expect(parseStipend('$50k - $70k')).toMatchObject({ min: 50000, max: 70000, currency: 'USD', period: 'year' });
    expect(parseStipend('€1,200 per month')).toMatchObject({ currency: 'EUR', period: 'month', min: 1200 });
    expect(parseStipend('Unpaid')).toMatchObject({ unpaid: true });
    expect(parseStipend('Competitive')).toMatchObject({ disclosed: false });
    expect(parseStipend('')).toMatchObject({ disclosed: false });
  });
  it('detects internships, levels and modes', () => {
    expect(looksLikeInternship('Werkstudent Backend')).toBe(true);
    expect(looksLikeInternship('Internal Tools Engineer')).toBe(false);
    expect(inferExperienceLevel('Senior Software Engineer')).toBe('senior');
    expect(inferExperienceLevel('Junior Developer')).toBe('entry');
    expect(inferWorkMode('Hybrid - London')).toBe('hybrid');
    expect(inferWorkMode('Remote in USA')).toBe('remote');
  });
  it('canonicalises URLs for duplicate detection', () => {
    expect(canonicalizeUrl('https://www.Example.com/jobs/1/?utm_source=x&ref=y#apply')).toBe('https://example.com/jobs/1');
  });
});

describe('search query builder', () => {
  it('expands roles into title variations and terms', () => {
    const q = buildSearchQuery({
      roles: ['MERN Stack Developer Intern'],
      skills: ['React', 'Node.js', 'Express', 'MongoDB'],
      countries: ['India'],
      cities: [],
      workModes: ['remote'],
      remoteWorldwide: true,
      internshipTypes: ['internship'],
      experienceLevels: ['internship'],
      datePostedWithinDays: 30,
    });
    expect(q.variants).toEqual(expect.arrayContaining(['MERN Developer Intern', 'Full Stack Developer Intern', 'React Developer Intern', 'Junior Full Stack Developer']));
    expect(q.titleTerms).toEqual(expect.arrayContaining(['mern stack', 'full stack', 'react']));
    // Search phrases keep "developer"/"engineer": "MERN Stack Developer", never just "MERN Stack" or "Software".
    expect(q.queries[0]).toBe('MERN Stack Developer');
    for (const [role, phrase] of [['Software Engineer Intern', 'Software Engineer'], ['Full Stack Developer Intern', 'Full Stack Developer'], ['Junior Backend Developer', 'Backend Developer'], ['AI/ML Intern', 'AI/ML'], ['Frontend Developer (Internship)', 'Frontend Developer']]) {
      expect(searchPhraseOfRole(role)).toBe(phrase);
    }
    expect(q.internshipFocus).toBe(true);
    expect(q.remote).toBe(true);
  });
});

const profile: MatchProfile = { skills: ['React', 'Node.js', 'Express', 'MongoDB', 'JavaScript'], keywords: ['dashboards', 'marketplace'], yearsOfExperience: 0.3 };
const basePrefs: MatchPreferences = {
  roles: ['Full Stack Developer Intern'],
  stipend: { min: 10000, max: 50000, currency: 'INR', paidOnly: false, includeUnpaid: true, includeUndisclosed: true },
  workModes: ['remote', 'hybrid', 'onsite'],
  remoteWorldwide: true,
  remoteEligibility: 'india',
  homeCountry: 'India',
  locations: [{ country: 'India', city: 'Bengaluru' }],
  experienceLevels: ['internship', 'entry'],
  requiredSkills: [],
  excludedKeywords: [],
  datePostedWithinDays: 30,
  needsVisaSponsorship: false,
  internshipTypes: ['internship'],
};
const goodJob: MatchableJob = {
  title: 'Full Stack Developer Intern',
  company: 'Acme',
  description: 'Build dashboards with React, Node.js, Express and MongoDB.',
  countries: [],
  workMode: 'remote',
  remoteScope: 'worldwide',
  remoteRegions: [],
  employmentType: 'internship',
  isInternship: true,
  experienceLevel: 'internship',
  stipend: { min: 20000, max: 25000, currency: 'INR', period: 'month', disclosed: true, unpaid: false },
  skills: ['React', 'Node.js', 'Express', 'MongoDB'],
};

describe('matching engine', () => {
  beforeEach(() => setRatesForTest({ USD: 1, INR: 93, EUR: 0.91 }));

  it('scores a strong match highly with explanations', () => {
    const m = matchJob(goodJob, profile, basePrefs);
    expect(m.score).toBeGreaterThanOrEqual(85);
    expect(m.relevant).toBe(true);
    expect(m.hardFiltered).toBe(false);
    expect(m.matchingSkills).toEqual(['React', 'Node.js', 'Express', 'MongoDB']);
    expect(m.missingSkills).toEqual([]);
    expect(m.reasons.join(' ')).toMatch(/React, Node\.js.*present in your CV/);
    expect(m.reasons.join(' ')).toMatch(/remote/i);
    expect(m.stipendMonthly).toBe(25000);
    const total = Object.values(m.breakdown).reduce((a, c) => a + c.weight, 0);
    expect(total).toBeCloseTo(1, 5);
  });

  it('lists missing skills and lowers the score', () => {
    const m = matchJob({ ...goodJob, skills: ['React', 'Kubernetes', 'Go', 'AWS'] }, profile, basePrefs);
    expect(m.missingSkills).toEqual(['Kubernetes', 'Go', 'AWS']);
    expect(m.score).toBeLessThan(matchJob(goodJob, profile, basePrefs).score);
  });

  it('converts currencies with exchange rates', () => {
    const m = matchJob({ ...goodJob, stipend: { min: 500, max: 500, currency: 'USD', period: 'month', disclosed: true } }, profile, basePrefs);
    expect(m.stipendMonthly).toBe(46500);
    expect(m.breakdown.stipend.score).toBe(1);
  });

  it('never compares currencies without a rate', () => {
    setRatesForTest(null);
    const m = matchJob({ ...goodJob, stipend: { min: 500, max: 500, currency: 'USD', period: 'month', disclosed: true } }, profile, basePrefs);
    expect(m.stipendMonthly).toBeUndefined();
    expect(m.breakdown.stipend.score).toBe(0.5);
    expect(m.breakdown.stipend.note).toMatch(/no reliable exchange rate/);
  });

  it('flags stipend below minimum', () => {
    const m = matchJob({ ...goodJob, stipend: { min: 5000, max: 5000, currency: 'INR', period: 'month', disclosed: true } }, profile, basePrefs);
    expect(m.issues.join(' ')).toMatch(/below your minimum/);
  });

  it('applies hard filters: unpaid, excluded keywords, location, remote eligibility', () => {
    expect(matchJob({ ...goodJob, stipend: { unpaid: true, disclosed: true } }, profile, { ...basePrefs, stipend: { ...basePrefs.stipend, paidOnly: true } }).hardFiltered).toBe(true);
    expect(matchJob(goodJob, profile, { ...basePrefs, excludedKeywords: ['dashboards'] }).hardFiltered).toBe(true);
    const onsiteUS = matchJob({ ...goodJob, workMode: 'onsite', countries: ['United States'], location: 'Austin, TX' }, profile, basePrefs);
    expect(onsiteUS.hardFiltered).toBe(true);
    expect(onsiteUS.issues.join(' ')).toMatch(/outside your preferred locations/);
    const usOnlyRemote = matchJob({ ...goodJob, remoteScope: 'restricted', countries: ['United States'] }, profile, basePrefs);
    expect(usOnlyRemote.hardFiltered).toBe(true);
    const anywhere = matchJob({ ...goodJob, remoteScope: 'restricted', countries: ['United States'] }, profile, { ...basePrefs, remoteEligibility: 'anywhere' });
    expect(anywhere.hardFiltered).toBe(false);
  });

  it('marks senior roles as eligibility issues', () => {
    const m = matchJob({ ...goodJob, title: 'Senior Full Stack Engineer', isInternship: false, employmentType: 'full-time', experienceLevel: 'senior', experienceText: '5+ years of experience' }, profile, basePrefs);
    expect(m.issues.join(' ')).toMatch(/senior role/i);
    expect(m.score).toBeLessThan(80);
  });

  it('supports "Other European countries"', () => {
    const m = matchJob({ ...goodJob, workMode: 'onsite', countries: ['Netherlands'], location: 'Amsterdam' }, profile, { ...basePrefs, locations: [{ country: 'Other European countries' }] });
    expect(m.hardFiltered).toBe(false);
    expect(m.breakdown.location.score).toBeGreaterThan(0.8);
  });
});

describe('scheduler', () => {
  it('computes daily and weekly next runs', () => {
    const from = new Date(2026, 10, 28, 10, 30); // Sat 28 Nov 2026 10:30
    expect(computeNextRun({ frequency: 'daily', hour: 9, dayOfWeek: 1 }, from)).toEqual(new Date(2026, 10, 29, 9, 0));
    expect(computeNextRun({ frequency: 'daily', hour: 18, dayOfWeek: 1 }, from)).toEqual(new Date(2026, 10, 28, 18, 0));
    expect(computeNextRun({ frequency: 'weekly', hour: 9, dayOfWeek: 1 }, from)).toEqual(new Date(2026, 10, 30, 9, 0));
  });
});

describe('private address detection', () => {
  it('blocks private, reserved and special IPv4 ranges', () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '0.0.0.0', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '192.0.2.10']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });
  it('blocks IPv6 loopback, local ranges and IPv4 hidden inside IPv6', () => {
    for (const ip of ['::', '::1', 'fd00::1', 'fe80::1', 'fec0::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', '::ffff:0:192.168.0.1', '64:ff9b::a00:1', '2002:c0a8:101::1', '2001:0:4136:e378::1', '2001:db8::1', 'not-an-ip']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });
  it('allows normal public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1']) {
      expect(isPrivateIp(ip), ip).toBe(false);
    }
  });
});

describe('private address detection (SSRF guard)', () => {
  it('blocks private, reserved and special IPv4 ranges', async () => {
    const { isPrivateIp } = await import('../src/utils/http.js');
    for (const ip of ['10.1.2.3', '127.0.0.1', '0.0.0.0', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '192.0.2.10']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '104.16.0.1']) expect(isPrivateIp(ip), ip).toBe(false);
  });
  it('unwraps IPv4 hidden inside IPv6 and blocks private IPv6 ranges', async () => {
    const { isPrivateIp } = await import('../src/utils/http.js');
    for (const ip of ['::1', '::', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '::ffff:7f00:1', '::127.0.0.1', '64:ff9b::10.0.0.1', '2002:c0a8:0101::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fec0::1', 'ff02::1', '2001:db8::1', 'not-an-ip']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '64:ff9b::8.8.8.8']) expect(isPrivateIp(ip), ip).toBe(false);
  });
});

describe('internship focus', () => {
  it('hides senior, mid-level and full-time roles unless the user chose them', async () => {
    const { internshipFocusGate } = await import('../src/services/matchingService.js');
    const prefs = { experienceLevels: ['internship', 'entry'], internshipTypes: ['internship'] } as never;
    const job = (o: Record<string, unknown>) => ({ title: 'Developer', isInternship: false, experienceLevel: 'unknown', employmentType: 'unknown', ...o }) as never;
    expect(internshipFocusGate(job({ title: 'Software Engineer Intern', isInternship: true }), prefs)).toBeNull();
    expect(internshipFocusGate(job({ title: 'Senior React Developer', experienceLevel: 'senior' }), prefs)).toMatch(/Senior role/);
    expect(internshipFocusGate(job({ experienceLevel: 'mid' }), prefs)).toMatch(/Mid-level/);
    expect(internshipFocusGate(job({ experienceText: '5+ years' }), prefs)).toMatch(/5\+ years/);
    expect(internshipFocusGate(job({ title: 'Junior Developer', experienceLevel: 'entry', employmentType: 'full-time' }), prefs)).toBeNull();
    expect(internshipFocusGate(job({ employmentType: 'full-time' }), prefs)).toMatch(/internships only/);
    const wantsFullTime = { experienceLevels: ['internship', 'entry'], internshipTypes: ['internship', 'full-time'] } as never;
    expect(internshipFocusGate(job({ employmentType: 'full-time' }), wantsFullTime)).toBeNull();
    const wantsMid = { experienceLevels: ['mid'], internshipTypes: ['full-time'] } as never;
    expect(internshipFocusGate(job({ experienceLevel: 'senior', employmentType: 'full-time' }), wantsMid)).toBeNull();
  });

  it('recognises internships described only in the job description', async () => {
    const { DESCRIBED_AS_INTERNSHIP, normaliseRaw } = await import('../src/services/jobStore.js');
    expect(DESCRIBED_AS_INTERNSHIP.test('This 6-month internship is based in Pune.')).toBe(true);
    expect(DESCRIBED_AS_INTERNSHIP.test('Our internship program runs every summer.')).toBe(true);
    expect(DESCRIBED_AS_INTERNSHIP.test('You have completed an internship in web development.')).toBe(false);
    expect(DESCRIBED_AS_INTERNSHIP.test('We offer a learning stipend.')).toBe(false);
    const n = normaliseRaw({ externalId: '1', title: 'Web Developer', company: 'X', applyUrl: 'https://x.example/1', description: 'This paid internship lasts 3 months.' }, 'k', 'K');
    expect(n).toMatchObject({ isInternship: true, employmentType: 'internship', experienceLevel: 'internship' });
    const senior = normaliseRaw({ externalId: '2', title: 'Senior Dev', company: 'X', applyUrl: 'https://x.example/2', experienceLevel: 'senior', description: 'Mentor our internship program.' }, 'k', 'K');
    expect(senior.isInternship).toBe(false);
  });
});

describe('provider HTTP errors', () => {
  it('retries a temporary failure once, then classifies errors without leaking URLs', async () => {
    const { http, clearHttpCache, UpstreamError } = await import('../src/utils/http.js');
    const { describeSourceError } = await import('../src/services/sourceHealth.js');
    const keyed = { key: 'demo', name: 'Demo API', mode: 'api', requiresCredentials: ['DEMO_APP_ID', 'DEMO_APP_KEY'] } as never;
    const { vi } = await import('vitest');
    clearHttpCache();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response('{"ok":1}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect(await http.getJson('https://api.example.com/jobs?app_key=SECRET')).toEqual({ ok: 1 });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      fetchMock.mockReset().mockResolvedValue(new Response('no', { status: 401 }));
      const auth = await http.getJson('https://api.demo.example/v1/jobs?app_key=SECRET').catch((e) => e);
      expect(auth).toBeInstanceOf(UpstreamError);
      expect(auth.kind).toBe('auth');
      expect(fetchMock).toHaveBeenCalledTimes(1); // auth errors are not retried
      const msg = describeSourceError(keyed, auth).message;
      expect(msg).toMatch(/rejected the API key.*DEMO_APP_ID \/ DEMO_APP_KEY/);
      expect(msg).not.toContain('SECRET');

      fetchMock.mockReset().mockResolvedValue(new Response('<html>maintenance</html>', { status: 200 }));
      const bad = await http.getJson('https://api.example.com/other').catch((e) => e);
      expect(bad.kind).toBe('malformed');
      // The same page is never cached as an answer, even for a cacheable request.
      const cacheable = () => http.getJson('https://api.example.com/feed', { cacheTtlSec: 60 });
      fetchMock.mockReset().mockResolvedValueOnce(new Response('<html>maintenance</html>')).mockResolvedValueOnce(new Response('{"ok":2}'));
      expect((await cacheable().catch((e) => e)).kind).toBe('malformed');
      expect(await cacheable()).toEqual({ ok: 2 });
      expect(await cacheable()).toEqual({ ok: 2 });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // A provider that asks for a long pause is not asked again at once.
      fetchMock.mockReset().mockResolvedValue(new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }));
      expect((await http.getJson('https://api.example.com/busy').catch((e) => e)).kind).toBe('rate_limit');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fetchMock.mockReset().mockRejectedValue(new TypeError('fetch failed'));
      const net = await http.getJson('https://api.example.com/down?api_key=SECRET', { retries: 0 }).catch((e) => e);
      expect(net.kind).toBe('network');
      expect(String(net.message)).not.toContain('SECRET');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('source status', () => {
  it('still reports a missing key for any source that declares one', async () => {
    const { sourceStatus } = await import('../src/services/sourceHealth.js');
    const keyed = { key: 'demo', name: 'Demo', mode: 'api', requiresCredentials: ['DEMO_KEY'], missingCredentials: () => ['DEMO_KEY'], isConfigured: () => false } as never;
    expect(sourceStatus(keyed)).toMatchObject({ status: 'needs_key', note: expect.stringContaining('DEMO_KEY') });
    const external = { key: 'x', name: 'X', mode: 'external', isConfigured: () => true } as never;
    expect(sourceStatus(external).status).toBe('external');
  });
});

describe('database connection log messages', () => {
  it('logs a first connection as info, and only a dropped connection as a warning', async () => {
    const { connectionMessage } = await import('../src/config/db.js');
    expect(connectionMessage(0, false)).toEqual({ level: 'info', text: 'Connecting to MongoDB' });
    expect(connectionMessage(0, true)).toEqual({ level: 'warn', text: 'MongoDB connection dropped; reconnecting' });
    expect(connectionMessage(3, true)).toEqual({ level: 'warn', text: 'MongoDB connection is closing; reconnecting' });
  });
});
