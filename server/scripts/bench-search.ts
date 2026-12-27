/**
 * LIVE timing of whole searches: real sources, throwaway in-memory database.
 * Run with:  npm run bench:search   (start the scraping service first to include it)
 * Contacts every permitted source once; never runs in CI. Results: docs/scrapling-performance-report.md.
 */
import '../tests/setup-env.js';
import mongoose from 'mongoose';
import { newUser, startDb, stopDb } from '../tests/helpers.js';

await startDb();
const { ApiCache, JobIdentity, JobMatch, SearchHistory } = await import('../src/models/index.js');
const { startSearch } = await import('../src/services/searchService.js');
const { http } = await import('../src/utils/http.js');
await Promise.all([ApiCache.init(), JobIdentity.init(), JobMatch.init()]);

async function run(label: string, user: mongoose.Types.ObjectId, roles: string[]) {
  const cpu = process.cpuUsage();
  let peakMb = 0;
  let firstMs: number | undefined;
  let tenMs: number | undefined;
  const t0 = Date.now();
  const { _id } = await startSearch(user, { roles }, { http });
  for (;;) {
    const h = (await SearchHistory.findById(_id).lean())!;
    const shown = await JobMatch.countDocuments({ user, lastSearch: _id, relevant: true });
    const ms = Date.now() - t0;
    if (shown > 0) firstMs ??= ms;
    if (shown >= 10) tenMs ??= ms;
    peakMb = Math.max(peakMb, process.memoryUsage().rss / 2 ** 20);
    if (h.status !== 'running') {
      const asked = h.sources.filter((s) => s.mode !== 'external');
      const used = process.cpuUsage(cpu);
      const { fetched, cached, unique, relevant } = h.totals!;
      console.log(`\n${label}: ${h.status}`);
      console.table({ firstMs, tenMs, totalMs: ms, fetched, cached, unique, relevant, sourcesFailed: `${asked.filter((s) => s.status !== 'ok').length}/${asked.length}`, cpuMs: Math.round((used.user + used.system) / 1000), peakRssMb: Math.round(peakMb) });
      console.table(asked.map((s) => ({ source: s.key, status: s.status, found: s.found, ms: s.durationMs, error: s.error?.slice(0, 80) })));
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

const [a, b] = await Promise.all([newUser(), newUser()]);
const id = (u: { id: string }) => new mongoose.Types.ObjectId(u.id);
await run('1. First search, empty database and cache', id(a), ['Software Engineer Intern']);
await run('2. Same user, same search again', id(a), ['Software Engineer Intern']);
await run('3. Another user, another role', id(b), ['Data Science Intern']);
const files = await ApiCache.estimatedDocumentCount();
console.log(`\nProvider answers in the shared cache: ${files}`);
await stopDb();
process.exit(0);
