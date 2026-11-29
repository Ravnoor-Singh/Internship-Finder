/**
 * End-to-end API tests against an in-memory MongoDB. Job sources are fed
 * MOCKED provider responses; nothing here is presented as a real listing.
 */
import crypto from 'node:crypto';
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { extractText, getDocumentProxy } from 'unpdf';
import { app, clearDb, fakeHttp, makeDocx, makePdf, newUser, startDb, stopDb, waitFor } from './helpers.js';
import * as fx from './fixtures.js';
import { startSearch } from '../src/services/searchService.js';
import { setRatesForTest } from '../src/services/fxService.js';
import { SearchHistory, User, Job, JobMatch } from '../src/models/index.js';
import { upsertJob } from '../src/services/jobStore.js';
import { checkUrl } from '../src/services/linkVerifier.js';
import { extractFromUrl } from '../src/services/importService.js';

beforeAll(async () => {
  await startDb();
  setRatesForTest({ USD: 1, INR: 93, EUR: 0.91, GBP: 0.76 });
});
afterAll(async () => {
  await stopDb();
});

describe('authentication', () => {
  it('registers, reads the session, logs out and logs back in', async () => {
    const { agent, email } = await newUser('Riya');
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ name: 'Riya', email });
    expect(me.body.user.passwordHash).toBeUndefined();
    await agent.post('/api/auth/logout').expect(200);
    await agent.get('/api/auth/me').expect(401);
    await agent.post('/api/auth/login').send({ email, password: 'wrong-pass1' }).expect(401);
    const login = await agent.post('/api/auth/login').send({ email, password: 'Passw0rd!' });
    expect(login.status).toBe(200);
    expect(String(login.headers['set-cookie'])).toMatch(/if_session=.*HttpOnly/i);
    await agent.get('/api/auth/me').expect(200);
  });

  it('validates input and rejects duplicate emails', async () => {
    const a = request(app());
    const bad = await a.post('/api/auth/register').send({ name: 'X', email: 'not-an-email', password: 'short' });
    expect(bad.status).toBe(400);
    const { email } = await newUser();
    const dup = await a.post('/api/auth/register').send({ name: 'Y', email, password: 'Passw0rd!' });
    expect(dup.status).toBe(409);
  });

  it('gives clear validation messages and stores only a bcrypt hash', async () => {
    const a = request(app());
    const weak = await a.post('/api/auth/register').send({ name: 'X', email: 'weak@example.com', password: 'abcdefgh' });
    expect(weak.status).toBe(400);
    expect(weak.body.message).toBe('Password must contain a number');
    const ok = await a.post('/api/auth/register').send({ name: 'Hash Check', email: 'Hash.Check@Example.com', password: 'Passw0rd!' });
    expect(ok.status).toBe(201);
    const stored = await User.findOne({ email: 'hash.check@example.com' }).select('+passwordHash').lean();
    expect(stored!.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(stored!.passwordHash).not.toContain('Passw0rd!');
  });

  it('returns 409 (not a generic error) when the same email signs up twice at once', async () => {
    const body = { name: 'Race', email: `race-${crypto.randomUUID()}@example.com`, password: 'Passw0rd!' };
    const [r1, r2] = await Promise.all([request(app()).post('/api/auth/register').send(body), request(app()).post('/api/auth/register').send(body)]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect([r1, r2].find((r) => r.status === 409)!.body.message).toMatch(/already exists/);
  });

  it('reports the database state in /health and answers 503 while it is down', async () => {
    const health = await request(app()).get('/api/health').expect(200);
    expect(health.body.db).toBe('connected');
    const state = vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(0 as never);
    try {
      const down = await request(app()).post('/api/auth/register').send({ name: 'X', email: 'down@example.com', password: 'Passw0rd!' });
      expect(down.status).toBe(503);
      expect(down.body.message).toMatch(/database is not reachable/i);
      await request(app()).get('/api/health').expect(503);
    } finally {
      state.mockRestore();
    }
  });

  it('blocks protected routes without a session', async () => {
    await request(app()).get('/api/preferences').expect(401);
    await request(app()).get('/api/matches').expect(401);
  });

  it('resets a password with a valid token and invalidates old sessions', async () => {
    const { agent, email } = await newUser();
    const forgot = await request(app()).post('/api/auth/forgot-password').send({ email });
    expect(forgot.status).toBe(200);
    const unknown = await request(app()).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(unknown.body.message).toBe(forgot.body.message); // no account enumeration
    // Replace the emailed token with one we know (the real token is only sent by email).
    const token = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ email }, { resetPasswordTokenHash: crypto.createHash('sha256').update(token).digest('hex'), resetPasswordExpires: new Date(Date.now() + 60000) });
    await request(app()).post('/api/auth/reset-password').send({ token: 'a'.repeat(64), password: 'NewPassw0rd' }).expect(400);
    await request(app()).post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd' }).expect(200);
    await agent.get('/api/auth/me').expect(401); // old session revoked
    await request(app()).post('/api/auth/login').send({ email, password: 'NewPassw0rd' }).expect(200);
    await request(app()).post('/api/auth/reset-password').send({ token, password: 'Another1pass' }).expect(400); // single use
  });
});

describe('CV upload and analysis', () => {
  it('parses a PDF CV and extracts skills', async () => {
    const { agent } = await newUser();
    const pdf = await makePdf();
    const res = await agent.post('/api/resume').attach('file', pdf, { filename: 'cv.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(201);
    expect(res.body.resume.analysis.skills).toEqual(expect.arrayContaining(['React', 'Node.js', 'Express', 'MongoDB']));
    expect(res.body.resume.storedName).toBeUndefined();
    const file = await agent.get('/api/resume/file').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    // The file is stored in MongoDB and comes back byte-for-byte.
    expect(Buffer.compare(file.body as Buffer, pdf)).toBe(0);
    const { StoredFile } = await import('../src/models/index.js');
    expect(await StoredFile.countDocuments({ kind: 'resume' })).toBeGreaterThan(0);
  });

  it('parses a DOCX CV, supports edits, replacement and deletion', async () => {
    const { agent } = await newUser();
    const up = await agent.post('/api/resume').attach('file', await makeDocx(), { filename: 'cv.docx' });
    expect(up.status).toBe(201);
    const a = up.body.resume.analysis;
    expect(a.skills).toEqual(expect.arrayContaining(['TypeScript', 'Python']));
    expect(a.education.length).toBeGreaterThan(0);
    const edited = await agent.put('/api/resume/analysis').send({ ...a, skills: [...a.skills, 'docker', 'Figma'] });
    expect(edited.status).toBe(200);
    expect(edited.body.resume.analysis.skills).toEqual(expect.arrayContaining(['Docker', 'Figma']));
    expect(edited.body.resume.editedByUser).toBe(true);
    const replaced = await agent.post('/api/resume').attach('file', await makePdf('SKILLS\nPython, Django, SQL, Pandas\nEDUCATION\nBSc Computer Science, Delhi University 2025'), { filename: 'new.pdf' });
    expect(replaced.body.resume.originalName).toBe('new.pdf');
    expect(replaced.body.resume.analysis.skills).toContain('Django');
    await agent.delete('/api/resume').expect(200);
    const after = await agent.get('/api/resume');
    expect(after.body.resume).toBeNull();
  });

  it('rejects wrong file types and disguised files', async () => {
    const { agent } = await newUser();
    const txt = await agent.post('/api/resume').attach('file', Buffer.from('hello'), { filename: 'cv.txt', contentType: 'text/plain' });
    expect(txt.status).toBe(415);
    const fake = await agent.post('/api/resume').attach('file', Buffer.from('this is not really a pdf file at all'), { filename: 'cv.pdf', contentType: 'application/pdf' });
    expect(fake.status).toBe(415);
  });
});

describe('preferences', () => {
  it('drops removed sources from saved and new source selections without losing other data', async () => {
    const { agent, id } = await newUser();
    const def = (await agent.get('/api/preferences')).body.preferences;
    const saved = await agent.put('/api/preferences').send({ ...def, roles: ['Web Developer Intern'], sources: ['himalayas', 'jobicy', 'googlejobs', 'internshala'] });
    expect(saved.status).toBe(200);
    expect(saved.body.preferences.sources).toEqual(['himalayas', 'googlejobs', 'internshala']);
    // A selection saved before the removal (only removed sources) still reads cleanly...
    const { UserPreferences } = await import('../src/models/index.js');
    await UserPreferences.updateOne({ user: id }, { $set: { sources: ['arbeitnow', 'jobicy'] } });
    const read = (await agent.get('/api/preferences')).body.preferences;
    expect(read.sources).toEqual([]);
    expect(read.roles).toEqual(['Web Developer Intern']);
    // ...and the database record itself is left untouched.
    expect((await UserPreferences.findOne({ user: id }).lean())!.sources).toEqual(['arbeitnow', 'jobicy']);
  });

  it('saves and validates preferences', async () => {
    const { agent } = await newUser();
    const def = await agent.get('/api/preferences');
    expect(def.body.preferences.stipend.currency).toBe('INR');
    const bad = await agent.put('/api/preferences').send({ ...def.body.preferences, stipend: { ...def.body.preferences.stipend, min: 5000, max: 100 } });
    expect(bad.status).toBe(400);
    const saved = await agent.put('/api/preferences').send({
      roles: ['MERN Stack Developer Intern', 'Frontend Developer Intern'],
      stipend: { min: 10000, max: 40000, currency: 'INR', paidOnly: false, includeUnpaid: false, includeUndisclosed: true },
      workModes: ['remote', 'hybrid'],
      remoteWorldwide: true,
      remoteEligibility: 'india',
      locations: [{ country: 'India', city: 'Bengaluru' }, { country: 'Germany', city: '' }],
      excludedKeywords: ['sales'],
      requiredSkills: ['reactjs'],
      schedule: { enabled: true, frequency: 'weekly', hour: 8, dayOfWeek: 1 },
    });
    expect(saved.status).toBe(200);
    const p = saved.body.preferences;
    expect(p.roles).toEqual(['MERN Stack Developer Intern', 'Frontend Developer Intern']);
    expect(p.requiredSkills).toEqual(['React']);
    expect(new Date(p.schedule.nextRunAt).getDay()).toBe(1);
  });
});

describe('discovery, matching, dashboard and tracking', () => {
  let agent: Awaited<ReturnType<typeof newUser>>['agent'];
  let userId: string;

  beforeAll(async () => {
    const u = await newUser('Searcher');
    agent = u.agent;
    userId = u.id;
    await agent.post('/api/resume').attach('file', await makePdf(), { filename: 'cv.pdf' });
    await agent.put('/api/preferences').send({
      roles: ['Full Stack Developer Intern', 'Software Engineer Intern'],
      stipend: { min: 10000, max: 0, currency: 'INR', paidOnly: false, includeUnpaid: true, includeUndisclosed: true },
      workModes: ['remote', 'onsite', 'hybrid'],
      remoteWorldwide: true,
      remoteEligibility: 'anywhere',
      locations: [{ country: 'India', city: '' }, { country: 'Germany', city: '' }, { country: 'United States', city: '' }],
      experienceLevels: ['internship', 'entry'],
      internshipTypes: ['internship'],
      datePostedWithinDays: 30,
    });
  });

  it('searches several sources in the background; one failing source does not stop the rest', async () => {
    const http = fakeHttp({
      'remotive.com': fx.remotiveFixture,
      'remoteok.com': new Error('HTTP 503 from remoteok.com'),
      'himalayas.app': fx.himalayasFixture,
      'weworkremotely.com': fx.wwrFixture,
      'raw.githubusercontent.com': fx.simplifyFixture,
      'frankfurter': { rates: { INR: 93, EUR: 0.91, GBP: 0.76 } },
    });
    const history = await startSearch(new mongoose.Types.ObjectId(userId), {
      // 'jobicy' was removed from the app: it must be ignored, not searched. 'googlejobs' has no key here.
      sources: ['remotive', 'remoteok', 'himalayas', 'weworkremotely', 'simplify', 'internshala', 'jobicy', 'googlejobs'],
    }, { http });
    const done = await waitFor(async () => {
      const h = await SearchHistory.findById(history._id).lean();
      return h?.status === 'completed' ? h : null;
    });
    const byKey = Object.fromEntries(done.sources.map((s) => [s.key, s]));
    expect(byKey.remoteok.status).toBe('error');
    expect(byKey.remoteok.error).toMatch(/503/);
    expect(byKey.remotive.status).toBe('ok');
    expect(byKey.himalayas.found).toBe(1);
    expect(byKey.internshala.status).toBe('external'); // its search links are still added
    expect(byKey.internshala.externalLinks.length).toBeGreaterThan(0);
    expect(byKey.googlejobs.status).toBe('skipped');
    expect(byKey.googlejobs.error).toMatch(/SERPAPI_API_KEY/);
    expect(byKey.jobicy).toBeUndefined();
    expect(http.calls.some((u) => /jobicy|serpapi|adzuna|jooble|arbeitnow/.test(u))).toBe(false);
    expect(done.totals.unique).toBeGreaterThanOrEqual(4);
    expect(done.totals.relevant).toBeGreaterThan(0);
    expect(done.queries).toEqual(expect.arrayContaining(['Full Stack Developer Intern']));

    const hist = await agent.get('/api/searches');
    expect(hist.body.items[0]._id).toBe(String(history._id));
  });

  it('reports source status from real runs, not from configuration', async () => {
    const res = await agent.get('/api/sources').expect(200);
    const byKey = Object.fromEntries(res.body.sources.map((s: { key: string }) => [s.key, s])) as Record<string, Record<string, unknown>>;
    expect(byKey.remotive).toMatchObject({ status: 'searchable', runnable: true, lastStatus: 'ok', lastTrigger: 'search' });
    expect(byKey.remotive.lastResultsAt).toBeTruthy();
    expect(byKey.remoteok).toMatchObject({ status: 'error', consecutiveFailures: 1 });
    expect(byKey.remoteok.lastError).toMatch(/503/);
    for (const removed of ['arbeitnow', 'jobicy']) expect(byKey[removed]).toBeUndefined();
    expect(byKey.googlejobs).toMatchObject({ status: 'needs_key', runnable: false, missingCredentials: ['SERPAPI_API_KEY'] });
    expect(byKey.adzuna).toMatchObject({ status: 'needs_key', missingCredentials: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'] });
    // LinkedIn listings would come in through Google Jobs, which has no key here.
    expect(byKey.linkedin).toMatchObject({ status: 'needs_key', mode: 'external', missingCredentials: ['SERPAPI_API_KEY'], coveredBy: ['googlejobs'] });
    expect(byKey.handshake).toMatchObject({ status: 'login_required', runnable: false, method: 'External search (login required)' });
    expect(byKey.wellfound.method).toBe('Public search discovery (SerpApi)');
    expect(byKey.googlejobs.method).toBe('Aggregator API');
    // The startup boards are live sources now; without a key they need one, and keep their search links.
    expect(byKey.wellfound).toMatchObject({ status: 'needs_key', mode: 'api', runnable: false, missingCredentials: ['SERPAPI_API_KEY'] });
    expect((byKey.wellfound.externalLinks as unknown[]).length).toBeGreaterThan(0);
    expect(byKey.internshala).toMatchObject({ status: 'needs_key', runnable: false, coveredBy: ['googlejobs'] });
    // Never queried in this test run, so it must not claim to work.
    expect(byKey.companyboards).toMatchObject({ status: 'not_tested', runnable: true });
    // Secrets never reach the client.
    expect(JSON.stringify(res.body)).not.toMatch(/api_key=|app_key=/);
  });

  it('marks a source unavailable after repeated failures and recovers after a success', async () => {
    const { remoteok } = await import('../src/integrations/sources/remoteok.js');
    const { recordFailure, recordSuccess, sourceStatus } = await import('../src/services/sourceHealth.js');
    const { JobSource } = await import('../src/models/index.js');
    await recordFailure(remoteok, new Error('boom'), 10, 'test');
    await recordFailure(remoteok, new Error('boom'), 10, 'test');
    expect(sourceStatus(remoteok, await JobSource.findOne({ key: 'remoteok' }).lean()).status).toBe('unavailable');
    await recordSuccess(remoteok, 4, 10, 'test');
    const h = await JobSource.findOne({ key: 'remoteok' }).lean();
    expect(h!.consecutiveFailures).toBe(0);
    expect(sourceStatus(remoteok, h).status).toBe('searchable');
  });

  it('tests a single source connection and refuses external-only or unknown sources', async () => {
    // A link-only source is not called: its generated search links are checked instead.
    const links = await agent.post('/api/sources/handshake/test').expect(200);
    expect(links.body.result).toMatchObject({ status: 'login_required', count: 0, linkCheck: { valid: 1, total: 1, invalid: [] } });
    await agent.post('/api/sources/not-a-source/test').expect(404);
    await agent.post('/api/sources/jobicy/test').expect(404); // removed source
    const keyed = await agent.post('/api/sources/googlejobs/test').expect(200);
    expect(keyed.body.result).toMatchObject({ status: 'needs_key', count: 0 });

    const { testSource } = await import('../src/services/sourceHealth.js');
    const { remotive } = await import('../src/integrations/sources/remotive.js');
    const ok = await testSource(remotive, { http: fakeHttp({ 'remotive.com': fx.remotiveFixture }) });
    expect(ok.status).toBe('searchable');
    expect(ok.count).toBeGreaterThan(0);
    expect(ok.samples[0].applyUrl).toMatch(/^https:\/\/remotive\.com\//);
    const { UpstreamError } = await import('../src/utils/http.js');
    const bad = await testSource(remotive, { http: fakeHttp({ 'remotive.com': new UpstreamError('HTTP 429 from remotive.com', 'rate_limit', 429) }) });
    expect(bad.status).toBe('rate_limited');
    expect(bad.error).toMatch(/Rate limit reached/);
    // A request that works but finds nothing is "No results", not "Searchable".
    const empty = await testSource(remotive, { http: fakeHttp({ 'remotive.com': { jobs: [] } }) });
    expect(empty).toMatchObject({ status: 'no_results', count: 0 });
  });

  it('lists matches with scores, filters and sorting', async () => {
    const all = await agent.get('/api/matches?view=all&sort=match');
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThan(0);
    const scores = all.body.items.map((i: { score: number }) => i.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    const top = all.body.items[0];
    expect(top.job.title).toBe('Full Stack Developer Intern');
    expect(top.reasons.length).toBeGreaterThan(0);

    const remote = await agent.get('/api/matches?view=all&modes=remote');
    expect(remote.body.items.every((i: { job: { workMode: string } }) => i.job.workMode === 'remote')).toBe(true);
    const us = await agent.get('/api/matches?view=all&countries=United%20States');
    expect(us.body.items.map((i: { job: { company: string } }) => i.job.company)).toContain('Stripe');
    const bySource = await agent.get('/api/matches?view=all&sources=himalayas');
    expect(bySource.body.items).toHaveLength(1);
    const company = await agent.get('/api/matches?view=all&sort=company');
    const names = company.body.items.map((i: { job: { company: string } }) => i.job.company);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    const stipend = await agent.get('/api/matches?view=all&sort=stipend');
    expect(stipend.body.items[0].stipendMonthly).toBeGreaterThan(0);
    const min = await agent.get('/api/matches?view=all&minScore=60');
    expect(min.body.items.every((i: { score: number }) => i.score >= 60)).toBe(true);
    const skill = await agent.get('/api/matches?view=all&skills=React');
    expect(skill.body.items.every((i: { job: { skills: string[] } }) => i.job.skills.includes('React'))).toBe(true);
    await agent.get('/api/matches?sort=bogus').expect(400);
  });

  it('shows dashboard statistics', async () => {
    const d = await agent.get('/api/dashboard');
    expect(d.status).toBe(200);
    expect(d.body.totals.discovered).toBeGreaterThan(0);
    expect(d.body.totals.sourcesSearched).toBe(4); // remotive, himalayas, weworkremotely, simplify (remoteok failed)
    expect(d.body.topMatches.length).toBeGreaterThan(0);
  });

  it('shows job details, saves, excludes and tracks applications', async () => {
    const list = await agent.get('/api/matches?view=all');
    const jobId = list.body.items[0].job._id;
    const detail = await agent.get(`/api/jobs/${jobId}`);
    expect(detail.body.job.description.length).toBeGreaterThan(10);
    expect(detail.body.match.breakdown.skills).toBeDefined();

    await agent.post(`/api/saved/${jobId}`).expect(201);
    const saved = await agent.get('/api/saved');
    expect(saved.body.items).toHaveLength(1);

    const created = await agent.post('/api/applications').send({ jobId, status: 'applied', notes: 'Sent CV' });
    expect(created.status).toBe(201);
    expect(created.body.application.appliedAt).toBeTruthy();
    const appId = created.body.application._id;
    const upd = await agent.patch(`/api/applications/${appId}`).send({ status: 'interview_scheduled', interviewAt: '2026-12-05', followUpAt: '2026-12-01' });
    expect(upd.body.application.status).toBe('interview_scheduled');
    expect(upd.body.application.history.map((h: { status: string }) => h.status)).toEqual(['applied', 'interview_scheduled']);
    await agent.patch(`/api/applications/${appId}`).send({ status: 'hired' }).expect(400);
    const apps = await agent.get('/api/applications');
    expect(apps.body.items[0].job.title).toBeTruthy();

    const other = list.body.items[1].job._id;
    await agent.post(`/api/matches/${other}/exclude`).expect(200);
    const after = await agent.get('/api/matches?view=all');
    expect(after.body.items.map((i: { job: { _id: string } }) => i.job._id)).not.toContain(other);
    const excluded = await agent.get('/api/matches?view=excluded');
    expect(excluded.body.items.map((i: { job: { _id: string } }) => i.job._id)).toContain(other);
    await agent.delete(`/api/matches/${other}/exclude`).expect(200);
  });

  it('keeps every user\'s data private', async () => {
    const stranger = await newUser('Stranger');
    const list = await agent.get('/api/matches?view=all');
    const jobId = list.body.items[0].job._id;
    await stranger.agent.get(`/api/jobs/${jobId}`).expect(404);
    const apps = await agent.get('/api/applications');
    await stranger.agent.patch(`/api/applications/${apps.body.items[0]._id}`).send({ status: 'rejected' }).expect(404);
    const s = await stranger.agent.get('/api/saved');
    expect(s.body.items).toHaveLength(0);
    const searches = await agent.get('/api/searches');
    await stranger.agent.get(`/api/searches/${searches.body.items[0]._id}`).expect(404);
    await stranger.agent.get('/api/resume/file').expect(404);
  });

  it('generates a PDF report with clickable application links, and a CSV export', async () => {
    const res = await agent.post('/api/reports').send({ format: 'pdf', scope: 'all' });
    expect(res.status).toBe(201);
    expect(res.body.report.filename).toMatch(/^Internship_Report_\d{4}-\d{2}-\d{2}\.pdf$/);
    const dl = await agent.get(`/api/reports/${res.body.report._id}/download`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(dl.status).toBe(200);
    const pdf = dl.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const raw = pdf.toString('latin1');
    expect(raw).toContain('/URI (https://remotive.com/remote-jobs/software-dev/full-stack-developer-intern-101)');
    const doc = await getDocumentProxy(new Uint8Array(pdf));
    const { text, totalPages } = await extractText(doc, { mergePages: true });
    expect(totalPages).toBeGreaterThanOrEqual(2);
    expect(text).toMatch(/Internship Report/);
    expect(text).toMatch(/Full Stack Developer Intern/);
    expect(text).toMatch(/Page 1 of \d+/);
    expect(text).toMatch(/Matching skills/i);

    const second = await agent.post('/api/reports').send({ format: 'pdf', scope: 'all' });
    expect(second.body.report.filename).toMatch(/_2\.pdf$/);

    const csv = await agent.post('/api/reports').send({ format: 'csv', scope: 'all' });
    expect(csv.status).toBe(201);
    const csvDl = await agent.get(`/api/reports/${csv.body.report._id}/download`);
    expect(csvDl.text).toMatch(/Match %,Title,Company/);
    const shortlisted = await agent.post('/api/reports').send({ format: 'pdf', scope: 'shortlisted' });
    expect(shortlisted.body.report.jobCount).toBe(1);
    const hist = await agent.get('/api/reports');
    expect(hist.body.items.length).toBe(4);

    const stranger = await newUser();
    await stranger.agent.get(`/api/reports/${res.body.report._id}/download`).expect(404);
  });
});

describe('SerpApi startup boards', () => {
  it('caches SerpApi responses in MongoDB for 6 hours, without the API key, and reuses them', async () => {
    const { env } = await import('../src/config/env.js');
    const { serpSearch } = await import('../src/integrations/sources/serpapi.js');
    const { ApiCache } = await import('../src/models/index.js');
    const saved = env.SERPAPI_API_KEY;
    env.SERPAPI_API_KEY = 'secret-key-123';
    try {
      const http = fakeHttp({
        'site%3Awellfound.com': { organic_results: [{ title: 'Intern at Acme', link: 'https://wellfound.com/jobs/1-intern' }] },
        'site%3Astartup.jobs': { error: "Google hasn't returned any results for this query." },
      });
      const first = await serpSearch({ engine: 'google', q: 'site:wellfound.com intern' }, http);
      // Same request with parameters in another order: answered from the database.
      const again = await serpSearch({ q: 'site:wellfound.com intern', engine: 'google' }, http);
      expect(again).toEqual(first);
      // "No results" is cached too, so it is not paid for twice.
      await serpSearch({ engine: 'google', q: 'site:startup.jobs intern' }, http);
      await serpSearch({ engine: 'google', q: 'site:startup.jobs intern' }, http);
      expect(http.calls).toHaveLength(2);
      const docs = await ApiCache.find().lean();
      expect(docs).toHaveLength(2);
      for (const d of docs) {
        expect(JSON.stringify(d)).not.toContain('secret-key-123');
        const ttlH = (d.expiresAt.getTime() - Date.now()) / 3600e3;
        expect(ttlH).toBeGreaterThan(5.9);
        expect(ttlH).toBeLessThanOrEqual(6);
      }
    } finally {
      env.SERPAPI_API_KEY = saved;
    }
  });

  it('falls back to the board\'s search links when the SerpApi quota is used up', async () => {
    const { env } = await import('../src/config/env.js');
    const { agent, id } = await newUser();
    const def = (await agent.get('/api/preferences')).body.preferences;
    await agent.put('/api/preferences').send({ ...def, roles: ['Software Engineer Intern'] }).expect(200);
    const saved = env.SERPAPI_API_KEY;
    env.SERPAPI_API_KEY = 'k';
    try {
      const http = fakeHttp({ 'serpapi.com': { error: 'Your account has run out of searches.' }, frankfurter: { rates: { INR: 93 } } });
      const history = await startSearch(new mongoose.Types.ObjectId(id), { sources: ['wellfound'] }, { http });
      const done = await waitFor(async () => {
        const h = await SearchHistory.findById(history._id).lean();
        return h?.status === 'completed' ? h : null;
      });
      const wf = done.sources.find((x) => x.key === 'wellfound')!;
      expect(wf.status).toBe('skipped');
      expect(wf.error).toMatch(/^Live search unavailable \(Monthly search quota used up \(SerpApi\).*Search links were added instead\.$/);
      expect(wf.externalLinks.length).toBeGreaterThan(0);
      // A finished search no longer blocks the next one (it used to, until notifications were sent).
      const next = await startSearch(new mongoose.Types.ObjectId(id), { sources: ['wellfound'] }, { http });
      await waitFor(async () => ((await SearchHistory.findById(next._id).lean())?.status === 'completed' ? true : null));
    } finally {
      env.SERPAPI_API_KEY = saved;
    }
  });
});

describe('database connection', () => {
  it('re-opens a dropped connection before handling a request, once for many waiting requests', async () => {
    const { connectDatabase, ensureDatabase } = await import('../src/config/db.js');
    const c = mongoose.connection;
    const uri = `mongodb://${c.host}:${c.port}/${c.name}`;
    await mongoose.disconnect();
    await connectDatabase(uri); // as the serverless entry does on the first request
    await mongoose.disconnect(); // the connection drops (paused instance, idle socket closed)
    expect(mongoose.connection.readyState).toBe(0);
    await Promise.all(Array.from({ length: 5 }, () => ensureDatabase()));
    expect(mongoose.connection.readyState).toBe(1);
    await ensureDatabase(); // already connected: nothing to do
    expect(await User.countDocuments()).toBeGreaterThanOrEqual(0);
  });
});

describe('SerpApi cache and cross-instance coordination (MongoDB)', () => {
  const okBody = { jobs_results: [{ job_id: 'x1', title: 'Software Engineer Intern' }] };
  const slowHttp = (reply: () => unknown, delayMs = 0) => {
    const calls: string[] = [];
    return {
      calls,
      http: {
        async getJson<T>(url: string) {
          calls.push(url);
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
          const v = reply();
          if (v instanceof Error) throw v;
          return v as T;
        },
        async getText() { return ''; },
        async postJson<T>() { return {} as T; },
      },
    };
  };
  let env: typeof import('../src/config/env.js')['env'];
  let serp: typeof import('../src/integrations/sources/serpapi.js');
  let ApiCache: typeof import('../src/models/index.js')['ApiCache'];
  let saved = '';
  beforeAll(async () => {
    ({ env } = await import('../src/config/env.js'));
    serp = await import('../src/integrations/sources/serpapi.js');
    ({ ApiCache } = await import('../src/models/index.js'));
    saved = env.SERPAPI_API_KEY;
    env.SERPAPI_API_KEY = 'k';
    Object.assign(serp.serpTuning, { lockWaitMs: 3000, lockPollMs: 50 });
  });
  afterAll(() => {
    env.SERPAPI_API_KEY = saved;
    Object.assign(serp.serpTuning, { lockWaitMs: 25_000, lockPollMs: 500 });
  });
  const params = (q: string) => ({ engine: 'google_jobs', q, location: 'Germany', hl: 'en' });

  it('serves a later instance from MongoDB, and asks SerpApi again once the entry has expired', async () => {
    await ApiCache.deleteMany({});
    serp.clearSerpMemory();
    const { http, calls } = slowHttp(() => okBody);
    await serp.serpSearch(params('persist'), http);
    serp.clearSerpMemory(); // a different serverless instance: empty memory
    await serp.serpSearch(params('persist'), http);
    expect(calls).toHaveLength(1);
    // No lock is left behind.
    expect(await ApiCache.countDocuments({ provider: 'serpapi-lock' })).toBe(0);
    await ApiCache.updateOne({ key: serp.serpCacheKey(params('persist')) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    serp.clearSerpMemory();
    await serp.serpSearch(params('persist'), http);
    expect(calls).toHaveLength(2);
  });

  it('still answers when the cache cannot be written', async () => {
    serp.clearSerpMemory();
    const { vi } = await import('vitest');
    const spy = vi.spyOn(ApiCache, 'updateOne').mockImplementation((() => Promise.reject(new Error('disk full'))) as never);
    try {
      const { http } = slowHttp(() => okBody);
      await expect(serp.serpSearch(params('write-fails'), http)).resolves.toEqual(okBody);
    } finally {
      spy.mockRestore();
    }
  });

  it('waits for another instance that is already making the same request, instead of paying twice', async () => {
    await ApiCache.deleteMany({});
    serp.clearSerpMemory();
    const key = serp.serpCacheKey(params('shared'));
    // Another instance holds the lock...
    await ApiCache.create({ key: `lock:${key}`, provider: 'serpapi-lock', body: '{}', expiresAt: new Date(Date.now() + 30_000) });
    const { http, calls } = slowHttp(() => okBody);
    const waiting = serp.serpSearch(params('shared'), http);
    // ...and stores its answer a moment later.
    setTimeout(() => void ApiCache.create({ key, provider: 'serpapi', body: JSON.stringify({ jobs_results: [{ job_id: 'from-other-instance' }] }), expiresAt: new Date(Date.now() + 60_000) }), 200);
    const r = await waiting;
    expect(calls).toHaveLength(0);
    expect(r.jobs_results?.[0]).toMatchObject({ job_id: 'from-other-instance' });
  });

  it('takes over a lock whose holder died (expired), or that was released without an answer', async () => {
    await ApiCache.deleteMany({});
    serp.clearSerpMemory();
    const stale = serp.serpCacheKey(params('stale'));
    await ApiCache.create({ key: `lock:${stale}`, provider: 'serpapi-lock', body: '{}', expiresAt: new Date(Date.now() - 1000) });
    const a = slowHttp(() => okBody);
    await serp.serpSearch(params('stale'), a.http);
    expect(a.calls).toHaveLength(1);

    const failed = serp.serpCacheKey(params('holder-failed'));
    await ApiCache.create({ key: `lock:${failed}`, provider: 'serpapi-lock', body: '{}', expiresAt: new Date(Date.now() + 30_000) });
    const b = slowHttp(() => okBody);
    const waiting = serp.serpSearch(params('holder-failed'), b.http);
    setTimeout(() => void ApiCache.deleteOne({ key: `lock:${failed}` }).exec(), 150); // the holder gave up
    await waiting;
    expect(b.calls).toHaveLength(1);
    expect(await ApiCache.countDocuments({ provider: 'serpapi-lock' })).toBe(0);
  });

  it('never caches a failure, and releases the lock after one', async () => {
    await ApiCache.deleteMany({});
    serp.clearSerpMemory();
    const { UpstreamError } = await import('../src/utils/http.js');
    const { http } = slowHttp(() => ({ error: 'Your account has run out of searches.' }));
    await expect(serp.serpSearch(params('quota'), http)).rejects.toBeInstanceOf(UpstreamError);
    expect(await ApiCache.countDocuments({})).toBe(0);
  });
});

describe('duplicate jobs', () => {
  it('matches a source id only within one source entry ($elemMatch)', async () => {
    await clearDb();
    const a = await upsertJob({ externalId: '1', title: 'Data Intern', company: 'Acme', applyUrl: 'https://acme.example/jobs/1', description: 'Data internship.' }, 'remotive', 'Remotive');
    await upsertJob({ externalId: '2', title: 'Data Intern', company: 'Acme', applyUrl: 'https://acme.example/jobs/1', description: 'Data internship.' }, 'himalayas', 'Himalayas');
    // "remotive" + id "2" appear on job A, but in different entries: this is a different listing.
    const b = await upsertJob({ externalId: '2', title: 'Backend Intern', company: 'Initech', applyUrl: 'https://initech.example/jobs/2', description: 'Go internship.' }, 'remotive', 'Remotive');
    expect(String(b!.job._id)).not.toBe(String(a!.job._id));
    expect(b!.created).toBe(true);
  });

  it('stores one job when several sources deliver the same posting at the same time', async () => {
    await clearDb();
    const base = { title: 'Frontend Intern', company: 'Globex', applyUrl: 'https://globex.example/careers/frontend-intern?utm_source=x', description: 'React internship.', location: 'Berlin' };
    const results = await Promise.all(
      ['remotive', 'himalayas', 'googlejobs', 'wellfound', 'simplify'].map((src, i) => upsertJob({ ...base, externalId: `id-${i}` }, src, src)),
    );
    expect(results.filter((r) => r!.created)).toHaveLength(1);
    expect(await Job.countDocuments()).toBe(1);
    const job = await Job.findOne().lean();
    expect(job!.sources).toHaveLength(5);
    expect(job!.applyUrl).toBe('https://globex.example/careers/frontend-intern');
  });

  it('keeps different internships at the same company apart', async () => {
    await clearDb();
    await Promise.all([
      upsertJob({ externalId: 'a', title: 'Frontend Intern', company: 'Globex', applyUrl: 'https://globex.example/jobs/1', description: 'React.' }, 'remotive', 'Remotive'),
      upsertJob({ externalId: 'b', title: 'Backend Intern', company: 'Globex', applyUrl: 'https://globex.example/jobs/2', description: 'Go.' }, 'remotive', 'Remotive'),
      upsertJob({ externalId: 'c', title: 'Frontend Intern', company: 'Globex', applyUrl: 'https://globex.example/jobs/3', description: 'Completely different internship on embedded firmware in C for drones.', location: 'Munich' }, 'himalayas', 'Himalayas'),
    ]);
    expect(await Job.countDocuments()).toBe(3);
  });
});

describe('listing corrections', () => {
  it('takes the corrected company when the same source re-delivers its own listing', async () => {
    const base = { externalId: 'g:https://welcometothejungle.com/en/companies/runna/jobs/x', title: 'Full Stack Engineer Intern (Growth)', applyUrl: 'https://www.welcometothejungle.com/en/companies/runna/jobs/x', description: 'Join Runna.', location: 'London' };
    const first = await upsertJob({ ...base, company: 'Internship in London' }, 'welcometothejungle', 'Welcome to the Jungle');
    const again = await upsertJob({ ...base, company: 'Runna' }, 'welcometothejungle', 'Welcome to the Jungle');
    expect(again!.created).toBe(false);
    const job = await Job.findById(first!.job._id).lean();
    expect(job).toMatchObject({ company: 'Runna', title: 'Full Stack Engineer Intern (Growth)' });
    // Another source merging into a job never renames it.
    await upsertJob({ ...base, externalId: 'other-1', company: 'Runna Ltd' }, 'simplify', 'Simplify');
    expect((await Job.findById(first!.job._id).lean())!.company).toBe('Runna');
  });
});

describe('listing URL safety', () => {
  it('never stores javascript: or data: links from a provider', async () => {
    const base = { externalId: 'u1', title: 'Frontend Intern', company: 'Safe Co', description: 'React internship.', location: 'Remote' };
    expect(await upsertJob({ ...base, applyUrl: 'javascript:alert(1)' }, 'remotive', 'Remotive')).toBeNull();
    expect(await upsertJob({ ...base, externalId: 'u2', applyUrl: 'data:text/html,hi' }, 'remotive', 'Remotive')).toBeNull();
    const r = await upsertJob({ ...base, externalId: 'u3', applyUrl: 'https://safe.example/jobs/1', sourceUrl: 'javascript:alert(1)' }, 'remotive', 'Remotive');
    const job = await Job.findById(r!.job._id).lean();
    expect(job!.sources[0].url).toBe('https://safe.example/jobs/1');
  });
});

describe('duplicate detection', () => {
  it('merges the same posting from two sources and keeps both references', async () => {
    await clearDb();
    const base = { externalId: 'a1', title: 'Backend Intern', company: 'Initech Ltd', applyUrl: 'https://initech.example/jobs/9?utm_source=x', description: 'Node.js APIs and PostgreSQL for payments.', location: 'Remote' };
    const r1 = await upsertJob(base, 'remotive', 'Remotive');
    const r2 = await upsertJob({ ...base, externalId: 'zz', company: 'Initech', applyUrl: 'https://www.initech.example/jobs/9', stipend: { min: 900, max: 900, currency: 'USD', period: 'month', disclosed: true, unpaid: false } }, 'remoteok', 'Remote OK');
    expect(r1!.created).toBe(true);
    expect(r2!.created).toBe(false);
    const job = await Job.findById(r1!.job._id).lean();
    expect(job!.sources.map((s) => s.source)).toEqual(['remotive', 'remoteok']);
    expect(job!.stipend!.disclosed).toBe(true);
    const r3 = await upsertJob({ ...base, externalId: 'b2', applyUrl: 'https://other.example/x', title: 'Backend Intern', company: 'Initech', location: 'Pune', description: 'Completely different internship about mobile games in Unity and C#.' }, 'himalayas', 'Himalayas');
    expect(r3!.created).toBe(true);
    expect(await Job.countDocuments()).toBe(2);
    expect(await JobMatch.countDocuments()).toBe(0);
  });
});

describe('link verification', () => {
  const mk = (status: number, body = '') => vi.fn(async () => new Response(body, { status }));
  it('distinguishes active, possibly expired, expired and unverified', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 }))); // robots.txt missing = allowed
    expect((await checkUrl('https://example.com/job', 0, mk(200, '<h1>Apply now</h1>'))).status).toBe('active');
    expect((await checkUrl('https://example.com/job', 0, mk(200, 'This job is no longer accepting applications'))).status).toBe('possibly_expired');
    const first = await checkUrl('https://example.com/job', 0, mk(404));
    expect(first.status).toBe('possibly_expired');
    expect((await checkUrl('https://example.com/job', first.failCount, mk(404))).status).toBe('expired');
    expect((await checkUrl('https://example.com/job', 0, mk(503))).status).toBe('unverified');
    expect((await checkUrl('https://example.com/job', 0, mk(403))).status).toBe('unverified');
    const down = await checkUrl('https://example.com/job', 1, vi.fn(async () => { throw new Error('ECONNRESET'); }));
    expect(down).toMatchObject({ status: 'unverified', failCount: 1 });
    expect((await checkUrl('http://127.0.0.1/admin', 0, mk(200))).status).toBe('unverified');
    vi.unstubAllGlobals();
  });
});

describe('manual import', () => {
  it('reads schema.org JobPosting data from a page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'React Developer Intern',
      description: '<p>Work with React and TypeScript for 3 months internship.</p>',
      datePosted: '2026-11-20',
      validThrough: '2026-12-31',
      employmentType: 'INTERN',
      hiringOrganization: { '@type': 'Organization', name: 'Example Corp' },
      jobLocation: { '@type': 'Place', address: { addressLocality: 'Pune', addressCountry: 'IN' } },
      baseSalary: { '@type': 'MonetaryAmount', currency: 'INR', value: { minValue: 15000, maxValue: 20000, unitText: 'MONTH' } },
    })}</script></head><body></body></html>`;
    const p = await extractFromUrl('https://example.com/careers/react-intern', vi.fn(async () => new Response(html, { status: 200 })));
    vi.unstubAllGlobals();
    expect(p).toMatchObject({ extractedFrom: 'json-ld', title: 'React Developer Intern', company: 'Example Corp', isInternship: true, countries: ['India'] });
    expect(p.stipend).toMatchObject({ min: 15000, max: 20000, currency: 'INR', period: 'month' });
  });

  it('refuses private network addresses', async () => {
    await expect(extractFromUrl('http://localhost:5000/api/health')).rejects.toThrow(/Private addresses/);
    await expect(extractFromUrl('http://192.168.1.1/')).rejects.toThrow(/Private addresses/);
  });

  it('saves a manually entered job and scores it', async () => {
    const { agent } = await newUser();
    await agent.put('/api/preferences').send({ roles: ['Frontend Developer Intern'], workModes: ['remote'] });
    const res = await agent.post('/api/jobs/import').send({ url: 'https://example.com/jobs/frontend-intern', title: 'Frontend Developer Intern', company: 'Example', workMode: 'remote', stipendMin: 15000, stipendCurrency: 'INR', save: true });
    expect(res.status).toBe(201);
    const d = await agent.get(`/api/jobs/${res.body.jobId}`);
    expect(d.body.saved).toBe(true);
    expect(d.body.match.score).toBeGreaterThan(0);
    expect(d.body.job.sources[0].source).toBe('manual');
  });
});
