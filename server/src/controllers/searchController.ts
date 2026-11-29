import type { Request, Response } from 'express';
import { JobSource, SearchHistory } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import pLimit from 'p-limit';
import { badRequest, notFound } from '../utils/errors.js';
import { http } from '../utils/http.js';
import { sourceStatus, testSource, type TestResult } from '../services/sourceHealth.js';
import { isSearchRunning, sourceCatalog, startSearch } from '../services/searchService.js';
import { buildSearchQuery } from '../services/queryBuilder.js';
import { loadMatchContext } from '../services/userContext.js';
import { ADAPTERS } from '../integrations/sources/index.js';

export async function listSources(req: Request, res: Response) {
  const u = currentUser(req);
  const [health, { profile, prefs }] = await Promise.all([JobSource.find().lean(), loadMatchContext(u.oid)]);
  const query = buildSearchQuery({
    roles: prefs.roles,
    skills: profile.skills,
    countries: prefs.locations.map((l) => l.country),
    cities: prefs.locations.map((l) => l.city ?? ''),
    workModes: prefs.workModes,
    remoteWorldwide: prefs.remoteWorldwide,
    internshipTypes: prefs.internshipTypes,
    experienceLevels: prefs.experienceLevels,
    datePostedWithinDays: prefs.datePostedWithinDays,
  });
  const byKey = new Map(health.map((h) => [h.key, h]));
  const sources = sourceCatalog().map((s) => {
    const h = byKey.get(s.key);
    const adapter = ADAPTERS.find((a) => a.key === s.key)!;
    const st = sourceStatus(adapter, h, (k) => byKey.get(k));
    return {
      ...s,
      status: st.status,
      statusNote: st.note,
      lastRunAt: h?.lastRunAt,
      lastSuccessAt: h?.lastSuccessAt,
      lastResultsAt: h?.lastResultsAt,
      lastStatus: h?.lastStatus ?? 'never',
      lastError: h?.lastError || undefined,
      lastErrorKind: h?.lastErrorKind || undefined,
      lastCount: h?.lastCount ?? 0,
      lastTrigger: h?.lastTrigger,
      consecutiveFailures: h?.consecutiveFailures ?? 0,
      externalLinks: adapter.externalLinks?.(query) ?? [],
    };
  });
  res.json({ sources, query: { variants: query.variants, queries: query.queries } });
}

export async function createSearch(req: Request, res: Response) {
  const u = currentUser(req);
  const body = req.body as { sources: string[]; roles: string[] };
  const history = await startSearch(u.oid, { sources: body.sources, roles: body.roles, trigger: 'manual' });
  res.status(202).json({ search: history.toObject() });
}

export async function listSearches(req: Request, res: Response) {
  const u = currentUser(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = 20;
  const [items, total] = await Promise.all([
    SearchHistory.find({ user: u.oid }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    SearchHistory.countDocuments({ user: u.oid }),
  ]);
  res.json({ items, total, page, pages: Math.ceil(total / limit), running: isSearchRunning(u.id) });
}

export async function getSearch(req: Request, res: Response) {
  const u = currentUser(req);
  const s = await SearchHistory.findOne({ _id: req.params.id, user: u.oid }).lean();
  if (!s) throw notFound('Search not found');
  res.json({ search: s });
}

export async function deleteSearch(req: Request, res: Response) {
  const u = currentUser(req);
  const r = await SearchHistory.deleteOne({ _id: req.params.id, user: u.oid, status: { $ne: 'running' } });
  if (!r.deletedCount) throw notFound('Search not found');
  res.json({ ok: true });
}

/** Runs one source for real with a broad internship query and records its health. */
export async function testSourceConnection(req: Request, res: Response) {
  const adapter = ADAPTERS.find((a) => a.key === req.params.key);
  if (!adapter) throw notFound('Unknown source');
  if (adapter.mode === 'external') throw badRequest(`${adapter.name} has no direct integration to test. It opens search links on the website instead.`);
  res.json({ result: await testSource(adapter, { http }) });
}

/** "Refresh sources": tests every source that can be queried right now. */
export async function testAllSources(_req: Request, res: Response) {
  const limit = pLimit(3);
  const testable = ADAPTERS.filter((a) => a.mode !== 'external');
  const results: TestResult[] = await Promise.all(testable.map((a) => limit(() => testSource(a, { http }))));
  res.json({ results });
}
