/**
 * Regression tests for the Phase 2 security and reliability fixes.
 * Everything runs against an in-memory MongoDB; no external service is called.
 */
import zlib from 'node:zlib';
import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { app, makeDocx, makePdf, newUser, startDb, stopDb } from './helpers.js';
import { Job, JobIdentity, JobMatch, RateLimit, SearchHistory, StoredFile, User } from '../src/models/index.js';
import { upsertJob } from '../src/services/jobStore.js';
import { SEARCH_STALE_MS, startSearch } from '../src/services/searchService.js';
import { inspectDocx, MAX_PDF_PAGES } from '../src/services/resumeParser.js';
import { assertPublicUrl, publicOnlyLookup } from '../src/utils/http.js';
import { sharedLimiter } from '../src/middleware/security.js';
import { canonicalSkill } from '../src/services/skills.js';
import { AUTH_COOKIE } from '../src/middleware/auth.js';

beforeAll(async () => {
  await startDb();
  await RateLimit.init();
});
afterAll(async () => {
  await stopDb();
});

/** Builds a ZIP archive (deflate) from in-memory entries, like a DOCX. */
function zip(entries: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, comp);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('password reset emails never reach production logs', () => {
  it('logs neither the recipient nor the message (which holds the reset link) when SMTP is missing', async () => {
    const before = process.env.NODE_ENV;
    vi.resetModules();
    process.env.NODE_ENV = 'production';
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { sendMail } = await import('../src/services/mailer.js');
      const sent = await sendMail('person@example.com', 'Reset your password', 'secret link https://x/reset-password?token=abc123');
      expect(sent).toBe(false);
      const printed = [...log.mock.calls, ...warn.mock.calls].flat().join(' ');
      expect(printed).not.toContain('abc123');
      expect(printed).not.toContain('person@example.com');
    } finally {
      process.env.NODE_ENV = before;
      log.mockRestore();
      warn.mockRestore();
      vi.resetModules();
    }
  });
});

describe('session cookie', () => {
  it('expires together with the token inside it', async () => {
    const res = await request(app()).post('/api/auth/register').send({ name: 'Cookie', email: `cookie-${Date.now()}@example.com`, password: 'Passw0rd!' });
    const cookie = String(res.headers['set-cookie']);
    const token = cookie.match(new RegExp(`${AUTH_COOKIE}=([^;]+)`))![1];
    const exp = (jwt.decode(token) as { exp: number }).exp;
    const expires = new Date(cookie.match(/Expires=([^;]+)/i)![1]).getTime() / 1000;
    expect(Math.abs(expires - exp)).toBeLessThanOrEqual(1);
  });
});

describe('CSRF: Origin check on requests that change data', () => {
  it('refuses a cross-site Origin and accepts the site itself or no Origin', async () => {
    const { agent } = await newUser();
    await agent.post('/api/notifications/read-all').set('Origin', 'https://evil.example').expect(403);
    await agent.post('/api/notifications/read-all').set('Origin', 'null').expect(403);
    await agent.post('/api/notifications/read-all').set('Origin', 'http://localhost:5173').expect(200); // CLIENT_URL
    await agent.post('/api/notifications/read-all').set('Host', 'app.example').set('Origin', 'https://app.example').expect(200); // same origin
    await agent.post('/api/notifications/read-all').expect(200); // API client without Origin
    await agent.get('/api/notifications').set('Origin', 'https://evil.example').expect(200); // reads are not state-changing
  });
});

describe('rate limits shared across instances (MongoDB store)', () => {
  const mkApp = () => {
    const a = express();
    a.use(express.json());
    a.post('/x', sharedLimiter('test', { windowMs: 60_000, limit: 3 }), (_req, res) => res.json({ ok: true }));
    return a;
  };
  it('counts requests from two app instances together and blocks over the limit', async () => {
    const one = mkApp();
    const two = mkApp();
    await request(one).post('/x').expect(200);
    await request(two).post('/x').expect(200);
    await request(one).post('/x').expect(200);
    const blocked = await request(two).post('/x');
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(await RateLimit.countDocuments({ client: /^test:/ })).toBe(1);
  });

  it('counts only failed logins per account, whatever the IP', async () => {
    const a = express();
    a.use(express.json());
    a.post(
      '/login',
      sharedLimiter('login-test', {
        windowMs: 60_000,
        limit: 2,
        skipSuccessfulRequests: true,
        keyGenerator: (req) => String(req.body?.email ?? '').toLowerCase(),
      }),
      (req, res) => res.status(req.body.password === 'right' ? 200 : 401).json({}),
    );
    await request(a).post('/login').send({ email: 'Victim@example.com', password: 'right' }).expect(200);
    await request(a).post('/login').send({ email: 'victim@example.com', password: 'x' }).expect(401);
    await request(a).post('/login').send({ email: 'victim@example.com', password: 'y' }).expect(401);
    await request(a).post('/login').send({ email: 'victim@example.com', password: 'z' }).expect(429);
    await request(a).post('/login').send({ email: 'other@example.com', password: 'x' }).expect(401);
  });
});

describe('searches cut off by the serverless time limit', () => {
  it('are marked failed instead of running forever, can be deleted, and no longer block a new search', async () => {
    const { agent, id } = await newUser();
    const stuck = await SearchHistory.create({
      user: id,
      status: 'running',
      startedAt: new Date(Date.now() - SEARCH_STALE_MS - 60_000),
      sources: [
        { key: 'remotive', name: 'Remotive', mode: 'api', status: 'running' },
        { key: 'himalayas', name: 'Himalayas', mode: 'api', status: 'ok', found: 3 },
      ],
    });
    const got = await agent.get(`/api/searches/${stuck._id}`).expect(200);
    expect(got.body.search.status).toBe('failed');
    expect(got.body.search.error).toMatch(/interrupted/);
    expect(got.body.search.sources.find((s: { key: string }) => s.key === 'remotive').status).toBe('error');
    expect(got.body.search.sources.find((s: { key: string }) => s.key === 'himalayas').status).toBe('ok');
    const list = await agent.get('/api/searches').expect(200);
    expect(list.body.running).toBe(false);
    await agent.delete(`/api/searches/${stuck._id}`).expect(200);
  });

  it('a search running in another instance blocks a second one (database check, not only memory)', async () => {
    const { agent, id } = await newUser();
    const other = await SearchHistory.create({ user: id, status: 'running', startedAt: new Date(), sources: [] });
    const res = await agent.post('/api/searches').send({ sources: ['remotive'], roles: ['Data Analyst Intern'] });
    expect(res.status).toBe(409);
    await agent.delete(`/api/searches/${other._id}`).expect(409); // still running: not deletable yet
    expect((await agent.get('/api/searches')).body.running).toBe(true);
    await SearchHistory.updateOne({ _id: other._id }, { status: 'completed' });
    await expect(
      startSearch(new (await import('mongoose')).Types.ObjectId(id), { sources: ['remotive'], roles: ['Data Analyst Intern'] }, { http: { getJson: async () => ({ jobs: [] }), getText: async () => '', postJson: async () => ({}) } }),
    ).resolves.toBeTruthy();
  });
});

describe('manual imports are private to the user who imports them', () => {
  const longText = (word: string) => `${word} `.repeat(400);

  it('never changes a shared listing that other users see', async () => {
    const shared = await upsertJob(
      { externalId: 'gh-1', title: 'Data Intern', company: 'Acme', applyUrl: 'https://acme.example/careers/data-intern', description: 'Real description of the internship.' },
      'remotive',
      'Remotive',
    );
    const { agent } = await newUser();
    const res = await agent
      .post('/api/jobs/import')
      .send({ url: 'https://acme.example/careers/data-intern', title: 'Totally Different Title', company: 'Evil Corp', description: longText('scam'), stipendMin: 999999, stipendCurrency: 'USD' })
      .expect(201);
    expect(res.body.jobId).not.toBe(String(shared!.job._id));
    const after = await Job.findById(shared!.job._id).lean();
    expect(after).toMatchObject({ title: 'Data Intern', company: 'Acme', description: 'Real description of the internship.' });
    expect(after!.sources.map((s) => s.source)).toEqual(['remotive']);
    expect(after!.stipend?.disclosed).toBe(false);
  });

  it("does not let one user's import overwrite another user's import of the same link", async () => {
    const a = await newUser('A');
    const b = await newUser('B');
    const url = 'https://jobs.example/backend-intern-42';
    const ra = await a.agent.post('/api/jobs/import').send({ url, title: 'Backend Intern', company: 'Initech' }).expect(201);
    const rb = await b.agent.post('/api/jobs/import').send({ url, title: 'Changed by B', company: 'B Corp', description: longText('b') }).expect(201);
    expect(rb.body.jobId).not.toBe(ra.body.jobId);
    expect((await a.agent.get(`/api/jobs/${ra.body.jobId}`)).body.job.title).toBe('Backend Intern');
    await b.agent.get(`/api/jobs/${ra.body.jobId}`).expect(404);
    // Importing the same link again updates the user's own copy.
    const again = await a.agent.post('/api/jobs/import').send({ url, title: 'Backend Intern (updated)', company: 'Initech' }).expect(201);
    expect(again.body.jobId).toBe(ra.body.jobId);
    expect(again.body.created).toBe(false);
  });

  it("keeps providers' listings out of a private import with the same link", async () => {
    const { agent } = await newUser();
    const url = 'https://jobs.example/ml-intern-7';
    const imp = await agent.post('/api/jobs/import').send({ url, title: 'ML Intern', company: 'Typed By User' }).expect(201);
    const fromProvider = await upsertJob({ externalId: 'p-7', title: 'ML Intern', company: 'Real Co', applyUrl: url, description: 'Provider text' }, 'remotive', 'Remotive');
    expect(String(fromProvider!.job._id)).not.toBe(imp.body.jobId);
    expect((await Job.findById(imp.body.jobId).lean())!.company).toBe('Typed By User');
  });

  it('releases identity keys that older versions bound to a manual import', async () => {
    const legacy = await Job.create({
      fingerprint: 'legacy|intern',
      canonicalUrl: 'https://legacy.example/job',
      title: 'Legacy Intern',
      company: 'Legacy',
      applyUrl: 'https://legacy.example/job',
      manualImport: true,
      sources: [{ source: 'manual', externalId: 'https://legacy.example/job' }],
    });
    await JobIdentity.create({ key: 'url:https://legacy.example/job', job: legacy._id, state: 'bound' });
    const r = await upsertJob({ externalId: 'l-1', title: 'Legacy Intern', company: 'Legacy', applyUrl: 'https://legacy.example/job' }, 'himalayas', 'Himalayas');
    expect(String(r!.job._id)).not.toBe(String(legacy._id));
    expect((await Job.findById(legacy._id).lean())!.sources).toHaveLength(1);
  });

  it('removes private imports, files and records when the account is deleted', async () => {
    const { agent, id } = await newUser();
    const imp = await agent.post('/api/jobs/import').send({ url: 'https://jobs.example/delete-me', title: 'Delete Me Intern', company: 'Gone' }).expect(201);
    await agent.post('/api/resume').attach('file', await makePdf(), { filename: 'cv.pdf', contentType: 'application/pdf' }).expect(201);
    await agent.delete('/api/account').send({ password: 'Passw0rd!' }).expect(200);
    expect(await Job.exists({ _id: imp.body.jobId })).toBeNull();
    expect(await JobMatch.exists({ user: id })).toBeNull();
    expect(await StoredFile.exists({ user: id })).toBeNull();
    expect(await User.exists({ _id: id })).toBeNull();
  });
});

describe('CV files are checked before parsing', () => {
  it('accepts a normal DOCX', async () => {
    expect(inspectDocx(await makeDocx())).toBeNull();
  });

  it('refuses a DOCX "zip bomb" without unpacking it in full', () => {
    const bomb = zip({ '[Content_Types].xml': Buffer.from('<Types/>'), 'word/document.xml': Buffer.alloc(60 * 1024 * 1024, 0x20) });
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(inspectDocx(bomb)).toMatch(/too large/);
  });

  it('refuses a ZIP that is not a Word document', () => {
    expect(inspectDocx(zip({ 'hello.txt': Buffer.from('hi') }))).toMatch(/no Word document/);
  });

  it('answers 422 for such uploads, without leaking parser internals', async () => {
    const { agent } = await newUser();
    const bomb = zip({ 'word/document.xml': Buffer.alloc(50 * 1024 * 1024, 0x20) });
    const res = await agent.post('/api/resume').attach('file', bomb, { filename: 'cv.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('UNSAFE_FILE');
    const broken = await agent.post('/api/resume').attach('file', Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200, 0x41)]), { filename: 'cv.pdf', contentType: 'application/pdf' });
    expect(broken.status).toBe(422);
    expect(broken.body.details).toBeUndefined();
  });

  it(`refuses a PDF with more than ${MAX_PDF_PAGES} pages`, async () => {
    const { agent } = await newUser();
    const many = await makePdf(Array.from({ length: 2000 }, (_, i) => `Line ${i} of a very long document`).join('\n'));
    const res = await agent.post('/api/resume').attach('file', many, { filename: 'cv.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('TOO_MANY_PAGES');
  });
});

describe('SSRF protection for user-supplied links', () => {
  it('refuses unusual ports', async () => {
    await expect(assertPublicUrl('https://93.184.215.14:22/')).rejects.toThrow(/unusual ports/);
    await expect(assertPublicUrl('http://93.184.215.14:6379/')).rejects.toThrow(/unusual ports/);
    await expect(assertPublicUrl('https://93.184.215.14:443/')).resolves.toBeTruthy();
  });

  it('checks the address at connect time (DNS rebinding): a name resolving to a private address is refused', async () => {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => publicOnlyLookup('localhost', {}, (e) => resolve(e)));
    expect(err?.code).toBe('EPRIVATE');
  });
});

describe('CV skill edits', () => {
  it('keeps a skill whose name is also another skill\'s alias (PostgreSQL is not renamed to SQL)', async () => {
    expect(canonicalSkill('PostgreSQL')).toBe('PostgreSQL');
    expect(canonicalSkill('postgres')).toBe('PostgreSQL');
    expect(canonicalSkill('MySQL')).toBe('MySQL');
    expect(canonicalSkill('t-sql')).toBe('SQL');
    const { agent } = await newUser();
    await agent.post('/api/resume').attach('file', await makePdf(), { filename: 'cv.pdf', contentType: 'application/pdf' }).expect(201);
    const before = (await agent.get('/api/resume')).body.resume.analysis;
    const skills = [...before.skills.filter((s: string) => s !== 'PostgreSQL'), 'PostgreSQL', 'SQL', 'Docker'];
    const saved = await agent.put('/api/resume/analysis').send({ ...before, skills }).expect(200);
    expect(saved.body.resume.analysis.skills).toEqual(expect.arrayContaining(['PostgreSQL', 'SQL', 'Docker']));
  });
});
