import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * Database-level identity of a job posting. Each reliable piece of identity
 * evidence is one document with a unique `key`:
 *   src:<source>|<externalId>   the listing id at one provider
 *   url:<canonical apply URL>   the posting's own link
 * A job can have many keys (one per provider that found it, plus its URL), but
 * a key belongs to exactly one job, which the unique index enforces across all
 * serverless instances: two instances inserting the same posting at once race
 * for the key, and only one of them creates the job.
 *
 * A key is first claimed as `pending` (before its job exists) and becomes
 * `bound` once the job is stored. A `pending` claim older than a minute whose
 * job never appeared was left by a crashed instance; it is cleared or, if the
 * job does exist, bound. Nothing here deletes or changes Job documents.
 */
const jobIdentitySchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    job: { type: Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    state: { type: String, enum: ['pending', 'bound'], default: 'pending' },
    claimedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);

export type JobIdentityDoc = InferSchemaType<typeof jobIdentitySchema>;
export const JobIdentity = model('JobIdentity', jobIdentitySchema);
