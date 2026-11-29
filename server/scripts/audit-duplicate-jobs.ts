/**
 * READ-ONLY audit of stored jobs. Changes nothing.
 * Run with:  npm run audit:duplicates   (uses MONGODB_URI from server/.env)
 *
 * Reports:
 *  1. jobs sharing a canonical URL                (certain duplicates)
 *  2. provider ids (source + externalId) on more than one job (certain duplicates)
 *  3. same company + title + known location, different links (likely duplicates, review)
 *  4. jobs holding two different ids from the same provider    (possibly two postings merged, review)
 *  5. identity records (JobIdentity) that point to a missing job, or claims left pending
 *
 * Cleaning up is a deliberate, separate step: saved jobs, applications and
 * matches point at specific job ids, so duplicates must be merged (moving those
 * references), never deleted blindly. Identity records are derived data:
 * `npm run backfill:identities` (dry run by default) rebuilds them.
 */
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/db.js';
import { Job, JobIdentity } from '../src/models/index.js';

await connectDatabase();
const total = await Job.estimatedDocumentCount();
const show = <T>(rows: T[], fmt: (r: T) => string) => rows.slice(0, 10).forEach((r) => console.log(`   ${fmt(r)}`));

const byUrl = await Job.aggregate<{ _id: string; n: number }>([
  { $match: { canonicalUrl: { $type: 'string', $ne: '' } } },
  { $group: { _id: '$canonicalUrl', n: { $sum: 1 } } },
  { $match: { n: { $gt: 1 } } },
  { $sort: { n: -1 } },
]);

const bySourceId = await Job.aggregate<{ _id: { source: string; externalId: string }; n: number }>([
  { $unwind: '$sources' },
  { $match: { 'sources.externalId': { $type: 'string', $ne: '' } } },
  { $group: { _id: { source: '$sources.source', externalId: '$sources.externalId' }, jobs: { $addToSet: '$_id' } } },
  { $project: { n: { $size: '$jobs' } } },
  { $match: { n: { $gt: 1 } } },
  { $sort: { n: -1 } },
]);

const likely = await Job.aggregate<{ _id: { fingerprint: string; location: string }; urls: string[]; n: number }>([
  { $match: { location: { $type: 'string', $ne: '' } } },
  { $group: { _id: { fingerprint: '$fingerprint', location: { $toLower: '$location' } }, urls: { $addToSet: '$canonicalUrl' }, n: { $sum: 1 } } },
  { $match: { n: { $gt: 1 } } },
  { $sort: { n: -1 } },
]);

const merged = await Job.aggregate<{ _id: unknown; title: string; company: string; source: string; ids: string[] }>([
  { $unwind: '$sources' },
  { $group: { _id: { job: '$_id', source: '$sources.source' }, title: { $first: '$title' }, company: { $first: '$company' }, ids: { $addToSet: '$sources.externalId' } } },
  { $match: { 'ids.1': { $exists: true } } },
  { $project: { _id: '$_id.job', source: '$_id.source', title: 1, company: 1, ids: 1 } },
]);

const identities = await JobIdentity.estimatedDocumentCount();
const dangling = await JobIdentity.aggregate<{ key: string }>([
  { $lookup: { from: 'jobs', localField: 'job', foreignField: '_id', as: 'j' } },
  { $match: { j: { $size: 0 } } },
  { $project: { key: 1 } },
]);
const stalePending = await JobIdentity.countDocuments({ state: 'pending', claimedAt: { $lt: new Date(Date.now() - 60_000) } });

console.log(`Jobs stored: ${total}; identity records: ${identities}\n`);
console.log(`1. Canonical URLs shared by more than one job: ${byUrl.length} (extra copies: ${byUrl.reduce((a, g) => a + g.n - 1, 0)})`);
show(byUrl, (g) => `${g.n} x ${g._id}`);
console.log(`2. Provider ids on more than one job: ${bySourceId.length}`);
show(bySourceId, (g) => `${g.n} x ${g._id.source} / ${String(g._id.externalId).slice(0, 80)}`);
console.log(`3. Same company + title + location, different links (likely duplicates, review): ${likely.length}`);
show(likely, (g) => `${g.n} x ${g._id.fingerprint} @ ${g._id.location}`);
console.log(`4. Jobs holding two different ids from the same provider (possibly two postings merged, review): ${merged.length}`);
show(merged, (g) => `${g.company} — ${g.title} (${g.source}: ${g.ids.length} ids)`);
console.log(`5. Identity records pointing to a missing job: ${dangling.length}; claims left pending over a minute: ${stalePending}`);
console.log(byUrl.length || bySourceId.length ? '\nCertain duplicates exist: merge them deliberately before relying on identities for old jobs.' : '\nNo certain duplicates.');
await mongoose.disconnect();
