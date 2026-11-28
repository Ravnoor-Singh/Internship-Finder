import { Schema, model, type InferSchemaType } from 'mongoose';

/** A job as scored for one user. Private to that user. */
const jobMatchSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    job: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
    score: { type: Number, required: true, min: 0, max: 100 },
    breakdown: { type: Schema.Types.Mixed, default: {} }, // component -> { score, weight, note }
    reasons: { type: [String], default: [] },
    issues: { type: [String], default: [] },
    matchingSkills: { type: [String], default: [] },
    missingSkills: { type: [String], default: [] },
    relevant: { type: Boolean, default: false },
    hardFiltered: { type: Boolean, default: false }, // fails a must-have preference
    excluded: { type: Boolean, default: false }, // user clicked "Exclude"
    matchedRoles: { type: [String], default: [] },
    // denormalised copies for fast filtering/sorting
    stipendMonthly: Number, // in the user's preferred currency, when convertible
    postedAt: Date,
    company: String,
    lastSearch: { type: Schema.Types.ObjectId, ref: 'SearchHistory' },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

jobMatchSchema.index({ user: 1, job: 1 }, { unique: true });
jobMatchSchema.index({ user: 1, score: -1 });
jobMatchSchema.index({ user: 1, lastSearch: 1 });

export type JobMatchData = InferSchemaType<typeof jobMatchSchema>;
export const JobMatch = model('JobMatch', jobMatchSchema);
