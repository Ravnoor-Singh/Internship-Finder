/**
 * LIVE check of every searchable source adapter against the real provider.
 * Run with:  npm run test:live
 * Prints how many relevant listings each source returned and a sample.
 */
import { ADAPTERS } from '../src/integrations/sources/index.js';
import { buildSearchQuery } from '../src/services/queryBuilder.js';
import { http } from '../src/utils/http.js';

const query = buildSearchQuery({
  roles: ['Full Stack Developer Intern', 'Software Engineer Intern'],
  skills: ['React', 'Node.js', 'MongoDB', 'TypeScript', 'Python'],
  countries: ['India'],
  cities: [],
  workModes: ['remote', 'hybrid', 'onsite'],
  remoteWorldwide: true,
  internshipTypes: ['internship'],
  experienceLevels: ['internship', 'entry'],
  datePostedWithinDays: 60,
});

let failed = 0;
for (const a of ADAPTERS) {
  if (a.mode === 'external') {
    console.log(`- ${a.name.padEnd(30)} external links only (${a.externalLinks!(query).length} links)`);
    continue;
  }
  if (!a.isConfigured()) {
    console.log(`- ${a.name.padEnd(30)} SKIPPED: needs ${a.requiresCredentials?.join(', ')}`);
    continue;
  }
  const t = Date.now();
  try {
    const jobs = await a.search!(query, { http });
    const sample = jobs[0] ? `e.g. "${jobs[0].title}" at ${jobs[0].company} -> ${jobs[0].applyUrl}` : '';
    console.log(`✓ ${a.name.padEnd(30)} ${String(jobs.length).padStart(4)} listings in ${Date.now() - t}ms ${sample}`);
  } catch (err) {
    failed++;
    console.log(`✗ ${a.name.padEnd(30)} FAILED: ${(err as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
