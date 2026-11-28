import { Schema, model } from 'mongoose';

export const APPLICATION_STATUSES = [
  'saved',
  'interested',
  'applied',
  'interview_scheduled',
  'interviewing',
  'rejected',
  'offer_received',
  'not_interested',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

const applicationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    job: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
    status: { type: String, enum: APPLICATION_STATUSES, default: 'interested' },
    notes: { type: String, default: '', maxlength: 5000 },
    appliedAt: Date,
    interviewAt: Date,
    followUpAt: Date,
    reminderSentAt: Date,
    history: {
      type: [{ status: String, at: { type: Date, default: Date.now }, _id: false }],
      default: [],
    },
  },
  { timestamps: true },
);
applicationSchema.index({ user: 1, job: 1 }, { unique: true });
applicationSchema.index({ followUpAt: 1, reminderSentAt: 1 });

export const Application = model('Application', applicationSchema);
