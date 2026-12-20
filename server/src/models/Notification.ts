import { Schema, model } from 'mongoose';

const notificationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: ['new_matches', 'search_completed', 'search_failed', 'reminder', 'system'],
      required: true,
    },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    link: String,
    read: { type: Boolean, default: false },
  },
  { timestamps: true },
);
notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
// The notification list: newest first for one user.
notificationSchema.index({ user: 1, createdAt: -1 });

export const Notification = model('Notification', notificationSchema);
