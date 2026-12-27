import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';

export const JOB_WORK_MODES = ['remote', 'hybrid', 'onsite', 'unknown'] as const;
export const VERIFICATION_STATUSES = ['active', 'possibly_expired', 'expired', 'unverified'] as const;

const sourceRefSchema = new Schema(
  {
    source: { type: String, required: true }, // adapter key, e.g. "remotive"
    sourceName: String,
    url: String, // listing page on that source
    externalId: String,
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

/**
 * A job listing. Jobs are public data shared across users; anything personal
 * (scores, saves, applications) lives in user-scoped collections.
 */
const jobSchema = new Schema(
  {
    fingerprint: { type: String, required: true, index: true }, // normalised company|title
    canonicalUrl: { type: String, index: true },
    title: { type: String, required: true, maxlength: 300 },
    company: { type: String, required: true, maxlength: 200 },
    companyLogo: String,
    companyUrl: String,
    description: { type: String, default: '' }, // plain text, never HTML
    summary: { type: String, default: '' },
    location: { type: String, default: '' },
    countries: { type: [String], default: [], index: true },
    workMode: { type: String, enum: JOB_WORK_MODES, default: 'unknown', index: true },
    remoteScope: { type: String, enum: ['worldwide', 'restricted', 'unknown'], default: 'unknown' },
    remoteRegions: { type: [String], default: [] },
    employmentType: { type: String, default: 'unknown' }, // internship | full-time | part-time | contract | unknown
    isInternship: { type: Boolean, default: false, index: true },
    experienceLevel: { type: String, default: 'unknown' }, // internship | entry | mid | senior | unknown
    experienceText: { type: String, default: '' },
    duration: { type: String, default: '' },
    stipend: {
      min: Number,
      max: Number,
      currency: String,
      period: { type: String, default: 'unknown' }, // month | year | week | hour | unknown
      disclosed: { type: Boolean, default: false },
      unpaid: { type: Boolean, default: false },
      raw: String,
    },
    skills: { type: [String], default: [], index: true },
    tags: { type: [String], default: [] },
    postedAt: { type: Date, index: true },
    deadline: Date,
    applyUrl: { type: String, required: true },
    sources: { type: [sourceRefSchema], default: [] },
    primarySource: { type: String, index: true },
    manualImport: { type: Boolean, default: false },
    importedBy: { type: Schema.Types.ObjectId, ref: 'User', index: { sparse: true } },
    verification: {
      status: { type: String, enum: VERIFICATION_STATUSES, default: 'unverified', index: true },
      lastCheckedAt: Date,
      httpStatus: Number,
      failCount: { type: Number, default: 0 },
      note: String,
    },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

// Recent internships shown at once while a search runs (services/searchService.ts).
jobSchema.index({ isInternship: 1, lastSeenAt: -1 });
jobSchema.index({ 'sources.source': 1, 'sources.externalId': 1 });

export type JobData = InferSchemaType<typeof jobSchema>;
export type JobDoc = HydratedDocument<JobData>;
export const Job = model('Job', jobSchema);
