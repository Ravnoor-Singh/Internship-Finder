/**
 * READ-ONLY audit of stored jobs, to run before adding any unique index.
 * Run with:  npm run audit:duplicates   (uses MONGODB_URI from server/.env)
 *
 * It reports, without changing anything:
 *  - jobs that share a canonical URL (a unique index on canonicalUrl would fail on these)
 *  - source references (source + externalId) that appear on more than one job
 * A unique index should only be added once both counts are 0, after the
 * duplicates have been merged deliberately (never deleted blindly: users'
 * saved jobs, applications and matches point at specific job ids).
 */
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/db.js';
import { Job } from '../src/models/index.js';

await connectDatabase();
const total = await Job.estimatedDocumentCount();

const byUrl = await Job.aggregate<{ _id: string; n: number }>([
  { $match: { canonicalUrl: { $type: 'string', $ne: '' } } },
  { $group: { _id: '$canonicalUrl', n: { $sum: 1 } } },
  { $match: { n: { $gt: 1 } } },
  { $sort: { n: -1 } },
]);

const bySourceId = await Job.aggregate<{ _id: { source: string; externalId: string }; n: number }>([
  { $unwind: '$sources' },
  { $group: { _id: { source: '$sources.source', externalId: '$sources.externalId' }, jobs: { $addToSet: '$_id' } } },
  { $project: { n: { $size: '$jobs' } } },
  { $match: { n: { $gt: 1 } } },
  { $sort: { n: -1 } },
]);

console.log(`Jobs stored: ${total}`);
console.log(`Canonical URLs shared by more than one job: ${byUrl.length} (extra copies: ${byUrl.reduce((a, g) => a + g.n - 1, 0)})`);
for (const g of byUrl.slice(0, 10)) console.log(`  ${g.n} x ${g._id}`);
console.log(`Source references on more than one job: ${bySourceId.length}`);
for (const g of bySourceId.slice(0, 10)) console.log(`  ${g.n} x ${g._id.source} / ${String(g._id.externalId).slice(0, 80)}`);
console.log(byUrl.length || bySourceId.length ? '\nNot safe to add unique indexes yet.' : '\nNo duplicates: a unique index on canonicalUrl can be added safely.');
await mongoose.disconnect();
