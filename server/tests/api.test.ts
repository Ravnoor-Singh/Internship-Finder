/**
 * End-to-end API tests against an in-memory MongoDB. Job sources are fed
 * MOCKED provider responses; nothing here is presented as a real listing.
 */
import crypto from 'node:crypto';
import { describe, expect, it, beforeAll, afterAll, beforeEach, vi } from 'vitest';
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
    expect(saved.body.preferences.sources).toEqual(['himalayas', 'internshala']);
    // A selection saved before the removal (only removed sources) still reads cleanly...
    const { UserPreferences } = await import('../src/models/index.js');
    await UserPreferences.updateOne({ user: id }, { $set: { sources: ['googlejobs', 'adzuna', 'jooble', 'jobicy'] } });
    const read = (await agent.get('/api/preferences')).body.preferences;
    expect(read.sources).toEqual([]);
    expect(read.roles).toEqual(['Web Developer Intern']);
    // ...and the database record itself is left untouched.
    expect((await UserPreferences.findOne({ user: id }).lean())!.sources).toEqual(['googlejobs', 'adzuna', 'jooble', 'jobicy']);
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
      // 'jobicy' and 'googlejobs' were removed from the app: they must be ignored, not searched.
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
    expect(byKey.googlejobs).toBeUndefined();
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
    for (const removed of ['arbeitnow', 'jobicy', 'googlejobs', 'adzuna', 'jooble']) expect(byKey[removed]).toBeUndefined();
    expect(byKey.linkedin).toMatchObject({ status: 'terms_restricted', mode: 'external', runnable: false, missingCredentials: [], policyUrl: 'https://www.linkedin.com/legal/user-agreement' });
    expect(byKey.handshake).toMatchObject({ status: 'login_required', runnable: false, method: 'External search / manual import' });
    // The startup boards keep their search links.
    expect(byKey.wellfound).toMatchObject({ status: 'terms_restricted', mode: 'external', runnable: false });
    expect((byKey.wellfound.externalLinks as unknown[]).length).toBeGreaterThan(0);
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
    // A link-only source is not called: its recorded policy is returned and its links are checked offline.
    const links = await agent.post('/api/sources/handshake/test').expect(200);
    expect(links.body.result).toMatchObject({ status: 'login_required', count: 0, policyCheck: { decision: 'login_required', url: 'https://joinhandshake.com/legal/tos/' }, linkCheck: { valid: 2, total: 2, invalid: [] } });
    await agent.post('/api/sources/not-a-source/test').expect(404);
    await agent.post('/api/sources/jobicy/test').expect(404); // removed source
    await agent.post('/api/sources/googlejobs/test').expect(404); // removed source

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
    // Clicking again does not contact a provider that just asked for fewer requests.
    const again = fakeHttp({ 'remotive.com': fx.remotiveFixture });
    expect(await testSource(remotive, { http: again })).toMatchObject({ status: 'rate_limited', errorCode: 'rate_limit', count: 0 });
    expect(again.calls).toEqual([]);
    const { JobSource } = await import('../src/models/index.js');
    await JobSource.updateOne({ key: 'remotive' }, { lastRunAt: new Date(Date.now() - 6 * 60_000) });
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
    expect(d.body.recentSearches.length).toBeGreaterThan(0);
    expect(d.body.recentSearches[0]).toMatchObject({ status: 'completed' });
    expect(d.body.recentSearches[0].sources).toBeUndefined(); // the list stays small
    expect(Array.isArray(d.body.upcoming)).toBe(true);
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

describe('job identity across instances (MongoDB unique keys)', () => {
  let store: typeof import('../src/services/jobStore.js');
  let JobIdentity: typeof import('../src/models/index.js')['JobIdentity'];
  beforeAll(async () => {
    store = await import('../src/services/jobStore.js');
    ({ JobIdentity } = await import('../src/models/index.js'));
    await JobIdentity.init(); // unique key index
  });
  beforeEach(async () => {
    await clearDb();
  });
  const listing = (over: Record<string, unknown> = {}) => ({
    externalId: 'gj-1',
    title: 'Software Engineer Intern',
    company: 'Acme',
    applyUrl: 'https://acme.example/careers/swe-intern',
    description: 'Build web services in Node.js and React during a 6 month internship.',
    location: 'Singapore',
    ...over,
  });

  it('stores one job, and its identity keys, when the same posting arrives twice in a row', async () => {
    await upsertJob(listing(), 'googlejobs', 'Google Jobs');
    const again = await upsertJob(listing(), 'googlejobs', 'Google Jobs');
    expect(again!.created).toBe(false);
    expect(await Job.countDocuments()).toBe(1);
    const keys = (await JobIdentity.find().lean()).map((i) => [i.key, i.state]);
    expect(keys).toEqual(expect.arrayContaining([['src:googlejobs|gj-1', 'bound'], ['url:https://acme.example/careers/swe-intern', 'bound']]));
  });

  it('stores one job when separate instances insert the same posting at the same moment', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => store.upsertJobAsSeparateInstance(listing(), 'googlejobs', 'Google Jobs')));
    expect(results.filter((r) => r!.created)).toHaveLength(1);
    expect(new Set(results.map((r) => String(r!.job._id))).size).toBe(1);
    expect(await Job.countDocuments()).toBe(1);
    expect(await JobIdentity.countDocuments({ state: 'pending' })).toBe(0);
  });

  it('reconciles different providers reporting the same link at the same moment', async () => {
    const results = await Promise.all([
      store.upsertJobAsSeparateInstance(listing({ externalId: 'a' }), 'googlejobs', 'Google Jobs'),
      store.upsertJobAsSeparateInstance(listing({ externalId: 'b' }), 'wellfound', 'Wellfound'),
      store.upsertJobAsSeparateInstance(listing({ externalId: 'c' }), 'simplify', 'Simplify'),
    ]);
    expect(new Set(results.map((r) => String(r!.job._id))).size).toBe(1);
    const job = await Job.findOne().lean();
    expect(job!.sources.map((x) => x.source).sort()).toEqual(['googlejobs', 'simplify', 'wellfound']);
  });

  it('identifies a posting by its link when the provider gives no id', async () => {
    await Promise.all([
      store.upsertJobAsSeparateInstance(listing({ externalId: '' }), 'remotive', 'Remotive'),
      store.upsertJobAsSeparateInstance(listing({ externalId: '' }), 'remotive', 'Remotive'),
    ]);
    expect(await Job.countDocuments()).toBe(1);
    expect((await JobIdentity.find().lean()).map((i) => i.key)).toEqual(['url:https://acme.example/careers/swe-intern']);
  });

  it('waits for another instance that has claimed the posting, then uses its job', async () => {
    const otherJob = new mongoose.Types.ObjectId();
    await JobIdentity.create({ key: 'url:https://acme.example/careers/swe-intern', job: otherJob, state: 'pending', claimedAt: new Date() });
    setTimeout(async () => {
      await Job.create({ _id: otherJob, ...store.normaliseRaw(listing({ externalId: 'other' }), 'wellfound', 'Wellfound'), sources: [] , fingerprint: 'acme|software engineer intern' });
      await JobIdentity.updateOne({ job: otherJob }, { $set: { state: 'bound' } });
    }, 150);
    const r = await store.upsertJobAsSeparateInstance(listing(), 'googlejobs', 'Google Jobs');
    expect(String(r!.job._id)).toBe(String(otherJob));
    expect(r!.created).toBe(false);
    expect(await Job.countDocuments()).toBe(1);
  });

  it('recovers from an instance that crashed mid-way', async () => {
    // Claimed but never stored its job (crashed before Job.create): the stale claim is cleared.
    await JobIdentity.create({ key: 'url:https://acme.example/careers/swe-intern', job: new mongoose.Types.ObjectId(), state: 'pending', claimedAt: new Date(Date.now() - 120_000) });
    const a = await store.upsertJobAsSeparateInstance(listing(), 'googlejobs', 'Google Jobs');
    expect(a!.created).toBe(true);
    expect(await JobIdentity.countDocuments({ job: a!.job._id, state: 'bound' })).toBe(2);
    // Stored its job but crashed before marking the claim bound: the claim is repaired, not duplicated.
    await clearDb();
    const jobId = new mongoose.Types.ObjectId();
    await Job.create({ _id: jobId, ...store.normaliseRaw(listing(), 'googlejobs', 'Google Jobs'), sources: [{ source: 'googlejobs', sourceName: 'Google Jobs', externalId: 'gj-1', url: 'https://acme.example/careers/swe-intern' }] });
    await JobIdentity.create({ key: 'src:googlejobs|gj-1', job: jobId, state: 'pending', claimedAt: new Date(Date.now() - 120_000) });
    const b = await store.upsertJobAsSeparateInstance(listing(), 'googlejobs', 'Google Jobs');
    expect(String(b!.job._id)).toBe(String(jobId));
    expect(await JobIdentity.findOne({ key: 'src:googlejobs|gj-1' }).lean()).toMatchObject({ state: 'bound' });
  });

  it('leaves no claims behind when storing the job fails, so a retry works', async () => {
    const spy = vi.spyOn(Job, 'create').mockImplementationOnce((() => Promise.reject(new Error('write conflict'))) as never);
    await expect(store.upsertJobAsSeparateInstance(listing(), 'googlejobs', 'Google Jobs')).rejects.toThrow('write conflict');
    spy.mockRestore();
    expect(await JobIdentity.countDocuments()).toBe(0);
    expect((await store.upsertJobAsSeparateInstance(listing(), 'googlejobs', 'Google Jobs'))!.created).toBe(true);
  });

  it('binds jobs stored before identities existed instead of creating a copy', async () => {
    const legacy = await Job.create({ ...store.normaliseRaw(listing(), 'googlejobs', 'Google Jobs'), sources: [{ source: 'googlejobs', sourceName: 'Google Jobs', externalId: 'gj-1', url: 'https://acme.example/careers/swe-intern' }] });
    const r = await upsertJob(listing({ externalId: 'wf-9' }), 'wellfound', 'Wellfound');
    expect(String(r!.job._id)).toBe(String(legacy._id));
    expect(await JobIdentity.countDocuments({ job: legacy._id })).toBe(2); // src:wellfound|wf-9 and the URL
  });

  it('keeps separate postings separate even when they race', async () => {
    const results = await Promise.all([
      store.upsertJobAsSeparateInstance(listing({ externalId: '1', applyUrl: 'https://acme.example/jobs/1', location: 'Singapore' }), 'googlejobs', 'Google Jobs'),
      store.upsertJobAsSeparateInstance(listing({ externalId: '2', applyUrl: 'https://acme.example/jobs/2', location: 'Germany' }), 'googlejobs', 'Google Jobs'),
      store.upsertJobAsSeparateInstance(listing({ externalId: '3', applyUrl: 'https://acme.example/jobs/3', title: 'Data Analyst Intern' }), 'googlejobs', 'Google Jobs'),
    ]);
    expect(results.every((r) => r!.created)).toBe(true);
    expect(await Job.countDocuments()).toBe(3);
  });
});

describe('same company and title: when are two listings the same posting?', () => {
  const long = (topic: string) => `${topic} `.repeat(60);
  const base = { canonicalUrl: 'https://a.example/1', description: 'Short text.', location: 'Singapore', workMode: 'onsite', duration: '' };
  let decide: typeof import('../src/services/jobStore.js')['sameCompanyTitleIsSamePosting'];
  beforeAll(async () => {
    ({ sameCompanyTitleIsSamePosting: decide } = await import('../src/services/jobStore.js'));
  });

  it('same known location (different sites): the same posting', () => {
    expect(decide(base, { ...base, canonicalUrl: 'https://b.example/9' })).toBe(true);
  });
  it('different known locations: different postings', () => {
    expect(decide(base, { ...base, canonicalUrl: 'https://b.example/9', location: 'Germany' })).toBe(false);
  });
  it('one location missing: unknown, never a match on its own', () => {
    expect(decide(base, { ...base, canonicalUrl: 'https://b.example/9', location: '' })).toBe(false); // the old rule said true
    // ...but the same long description is strong enough evidence.
    expect(decide({ ...base, description: long('react node intern') }, { ...base, canonicalUrl: 'https://b.example/9', location: '', description: long('react node intern') })).toBe(true);
  });
  it('both locations missing: needs strong evidence', () => {
    expect(decide({ ...base, location: '' }, { ...base, canonicalUrl: 'https://b.example/9', location: '' })).toBe(false);
  });
  it('same location but clearly different long descriptions: different postings', () => {
    expect(decide({ ...base, description: long('embedded firmware drones c') }, { ...base, canonicalUrl: 'https://b.example/9', description: long('react frontend design system') })).toBe(false);
  });
  it('remote and on-site openings, or different durations: different postings', () => {
    expect(decide(base, { ...base, canonicalUrl: 'https://b.example/9', workMode: 'remote' })).toBe(false);
    expect(decide({ ...base, duration: '3 months' }, { ...base, canonicalUrl: 'https://b.example/9', duration: '6 months' })).toBe(false);
  });
  it('two links on the same site: different postings unless the texts match', () => {
    expect(decide(base, { ...base, canonicalUrl: 'https://a.example/2' })).toBe(false);
  });

  it('stores two jobs for two listings when one has no location (the old rule merged them)', async () => {
    await clearDb();
    await upsertJob({ externalId: 'x', title: 'Software Engineer Intern', company: 'ABC Technologies', applyUrl: 'https://abc.example/jobs/sg', description: 'Internship.', location: 'Singapore' }, 'googlejobs', 'Google Jobs');
    await upsertJob({ externalId: 'y', title: 'Software Engineer Intern', company: 'ABC Technologies', applyUrl: 'https://other-board.example/abc-swe', description: 'Internship.' }, 'startupjobs', 'Startup.jobs');
    await upsertJob({ externalId: 'z', title: 'Software Engineer Intern', company: 'ABC Technologies', applyUrl: 'https://third.example/abc-de', description: 'Internship.', location: 'Germany' }, 'wellfound', 'Wellfound');
    expect(await Job.countDocuments()).toBe(3);
  });
});

describe('Job sources dashboard dates', () => {
  // The page's own date logic (client/src/lib/sourceChecks.ts), tested on real API responses.
  let summarize: typeof import('../../client/src/lib/sourceChecks.js')['summarizeSourceChecks'];
  beforeAll(async () => {
    ({ summarizeSourceChecks: summarize } = await import('../../client/src/lib/sourceChecks.js'));
  });
  // One fixed clock for the whole test, so the same offset always gives the same timestamp.
  const now = Date.now();
  const t = (min: number) => new Date(now - min * 60_000).toISOString();

  it('separates the last check, the last listings and a failed attempt', () => {
    expect(summarize({ mode: 'api', lastStatus: 'ok', lastRunAt: t(5), lastSuccessAt: t(5) })).toEqual({ kind: 'checked', lastCheckedAt: t(5) }); // worked, no listings
    expect(summarize({ mode: 'api', lastStatus: 'ok', lastRunAt: t(5), lastSuccessAt: t(5), lastResultsAt: t(60) })).toMatchObject({ kind: 'checked', lastCheckedAt: t(5), lastResultsAt: t(60) });
    expect(summarize({ mode: 'api', lastStatus: 'error', lastRunAt: t(1), lastSuccessAt: t(30) })).toMatchObject({ kind: 'checked', lastCheckedAt: t(30), lastAttemptFailedAt: t(1) });
    expect(summarize({ mode: 'api', lastStatus: 'error', lastRunAt: t(2) })).toEqual({ kind: 'never_succeeded', lastAttemptAt: t(2) }); // only an attempt
    expect(summarize({ mode: 'api', lastStatus: 'never' })).toEqual({ kind: 'never_checked' });
    expect(summarize({ mode: 'external', lastStatus: 'never' })).toEqual({ kind: 'not_queried' });
  });

  it('shows a successful zero-result check as checked (it used to say "Never"), straight from the API', async () => {
    const { agent } = await newUser();
    const { recordSuccess, recordFailure } = await import('../src/services/sourceHealth.js');
    const { himalayas } = await import('../src/integrations/sources/himalayas.js');
    const { remoteok } = await import('../src/integrations/sources/remoteok.js');
    const { JobSource } = await import('../src/models/index.js');
    await JobSource.deleteMany({ key: { $in: ['himalayas', 'remoteok'] } });
    await recordSuccess(himalayas, 0, 120, 'test'); // worked, found nothing
    await recordFailure(remoteok, new Error('boom'), 50, 'test'); // never worked
    const res = await agent.get('/api/sources').expect(200);
    const byKey = Object.fromEntries(res.body.sources.map((x: { key: string }) => [x.key, x]));
    expect(byKey.himalayas.lastSuccessAt).toBeTruthy();
    expect(byKey.himalayas.lastResultsAt).toBeUndefined();
    expect(summarize(byKey.himalayas)).toMatchObject({ kind: 'checked' });
    expect(byKey.himalayas.status).toBe('no_results');
    expect(summarize(byKey.remoteok)).toMatchObject({ kind: 'never_succeeded' });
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
