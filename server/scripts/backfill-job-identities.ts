/**
 * Creates JobIdentity records (provider id and canonical URL keys) for jobs
 * stored before identities existed. DRY RUN by default: it only reports.
 *
 *   npm run backfill:identities            report what would be created
 *   npm run backfill:identities -- --apply create the missing identity records
 *
 * Safe and reversible:
 *  - it never changes or deletes a Job, saved job, application or match
 *  - it only inserts identity keys nobody owns yet; a key already owned by
 *    another job (an existing duplicate) is reported and left alone
 *  - identity records are derived data: deleting the `jobidentities`
 *    collection undoes this script, and the app rebuilds keys on its own as
 *    sources report jobs again
 * Not running it is also fine: the app binds keys to old jobs lazily, the next
 * time a source reports them.
 */
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/db.js';
import { Job, JobIdentity } from '../src/models/index.js';

const apply = process.argv.includes('--apply');
await connectDatabase();
await JobIdentity.init(); // the unique key index must exist before inserting

const owner = new Map<string, string>(); // key -> job id (first job wins, in _id order)
const conflicts: { key: string; jobs: string[] }[] = [];
for await (const job of Job.find({}, { canonicalUrl: 1, sources: 1 }).sort({ _id: 1 }).lean().cursor()) {
  const keys = new Set<string>();
  for (const s of job.sources ?? []) if (s.externalId) keys.add(`src:${s.source}|${s.externalId}`.slice(0, 900));
  if (job.canonicalUrl) keys.add(`url:${job.canonicalUrl}`.slice(0, 900));
  for (const key of keys) {
    const prev = owner.get(key);
    if (!prev) owner.set(key, String(job._id));
    else if (prev !== String(job._id)) conflicts.push({ key, jobs: [prev, String(job._id)] });
  }
}

const existing = new Set((await JobIdentity.find({}, { key: 1 }).lean()).map((i) => i.key));
const conflicted = new Set(conflicts.map((c) => c.key));
const missing = [...owner.entries()].filter(([key]) => !existing.has(key) && !conflicted.has(key));

console.log(`Identity keys found on jobs: ${owner.size}; already recorded: ${owner.size - missing.length - conflicted.size}; missing: ${missing.length}`);
console.log(`Keys shared by more than one job (existing duplicates, left alone): ${conflicted.size}`);
for (const c of conflicts.slice(0, 10)) console.log(`   ${c.key.slice(0, 100)} -> jobs ${c.jobs.join(', ')}`);

if (!apply) {
  console.log('\nDry run: nothing was written. Run with --apply to create the missing records.');
} else {
  let created = 0;
  for (let i = 0; i < missing.length; i += 500) {
    const batch = missing.slice(i, i + 500).map(([key, job]) => ({ key, job: new mongoose.Types.ObjectId(job), state: 'bound', claimedAt: new Date() }));
    try {
      const r = await JobIdentity.insertMany(batch, { ordered: false });
      created += r.length;
    } catch (err) {
      // Keys claimed meanwhile by the running app are skipped (duplicate key); anything else is a real error.
      const e = err as { code?: number; insertedDocs?: unknown[]; writeErrors?: { code?: number }[] };
      if (!(e.writeErrors ?? []).every((w) => w.code === 11000)) throw err;
      created += e.insertedDocs?.length ?? 0;
    }
  }
  console.log(`\nCreated ${created} identity records.`);
}
await mongoose.disconnect();
