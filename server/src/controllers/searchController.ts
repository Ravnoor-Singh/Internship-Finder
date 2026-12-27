import type { Request, Response } from 'express';
import { JobSource, SearchHistory } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import pLimit from 'p-limit';
import { conflict, notFound } from '../utils/errors.js';
import { http } from '../utils/http.js';
import { sourceStatus, summarizeTests, testSource, type TestResult } from '../services/sourceHealth.js';
import { expireStaleSearches, hasRunningSearch, sourceCatalog, startSearch } from '../services/searchService.js';
import { buildSearchQuery } from '../services/queryBuilder.js';
import { loadMatchContext } from '../services/userContext.js';
import { ADAPTERS } from '../integrations/sources/index.js';

/** While a source's last good answer is still cached, searches reuse it. */
function freshUntil(h: { lastSuccessAt?: Date | null; lastFetchedAt?: Date | null; lastCached?: boolean | null } | undefined, cacheSec?: number) {
  // A reused answer whose age is unknown gets no time at all.
  const read = h?.lastFetchedAt ?? (h?.lastCached ? undefined : h?.lastSuccessAt);
  const until = read && cacheSec ? read.getTime() + cacheSec * 1000 : 0;
  return until > Date.now() ? new Date(until) : undefined;
}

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
    const st = sourceStatus(adapter, h);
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
      lastInternships: h?.lastInternships ?? undefined,
      lastCached: h?.lastCached ?? undefined,
      lastPartial: h?.lastPartial ?? undefined,
      lastDurationMs: h?.lastDurationMs ?? undefined,
      freshUntil: freshUntil(h, adapter.cacheSec),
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
  await expireStaleSearches(u.oid);
  const [items, total, running] = await Promise.all([
    SearchHistory.find({ user: u.oid }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    SearchHistory.countDocuments({ user: u.oid }),
    hasRunningSearch(u.oid),
  ]);
  res.json({ items, total, page, pages: Math.ceil(total / limit), running });
}

export async function getSearch(req: Request, res: Response) {
  const u = currentUser(req);
  await expireStaleSearches(u.oid);
  const s = await SearchHistory.findOne({ _id: req.params.id, user: u.oid }).lean();
  if (!s) throw notFound('Search not found');
  res.json({ search: s });
}

export async function deleteSearch(req: Request, res: Response) {
  const u = currentUser(req);
  await expireStaleSearches(u.oid);
  const r = await SearchHistory.deleteOne({ _id: req.params.id, user: u.oid, status: { $nin: ['running', 'queued'] } });
  if (!r.deletedCount) {
    if (await SearchHistory.exists({ _id: req.params.id, user: u.oid })) throw conflict('This search is still running. Delete it once it has finished.');
    throw notFound('Search not found');
  }
  res.json({ ok: true });
}

/** Runs one source for real with a broad internship query and records its health. */
export async function testSourceConnection(req: Request, res: Response) {
  const adapter = ADAPTERS.find((a) => a.key === req.params.key);
  if (!adapter) throw notFound('Unknown source');
  // Link-only sources are never called: the result is their recorded policy.
  res.json({ result: await testSource(adapter, { http }) });
}

/** "Refresh sources": tests every source that can be queried right now. */
export async function testAllSources(_req: Request, res: Response) {
  const limit = pLimit(3);
  const testable = ADAPTERS.filter((a) => a.mode !== 'external');
  const results: TestResult[] = await Promise.all(testable.map((a) => limit(() => testSource(a, { http }))));
  res.json({ results, summary: summarizeTests(results, ADAPTERS.length - testable.length) });
}
