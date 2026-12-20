import { Schema, model } from 'mongoose';

/** The user's shortlist. */
const savedJobSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    job: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
    note: { type: String, default: '', maxlength: 2000 },
  },
  { timestamps: true },
);
savedJobSchema.index({ user: 1, job: 1 }, { unique: true });
// The shortlist: newest first for one user.
savedJobSchema.index({ user: 1, createdAt: -1 });

export const SavedJob = model('SavedJob', savedJobSchema);
