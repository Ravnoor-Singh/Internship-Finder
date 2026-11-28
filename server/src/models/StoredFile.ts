import { Schema, model } from 'mongoose';

/**
 * Private file contents (uploaded CVs and generated reports), kept in MongoDB
 * so the app also works on hosts without a persistent disk (e.g. Vercel).
 * Never served publicly: only the owner's authenticated routes read it.
 */
const storedFileSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    kind: { type: String, enum: ['resume', 'report'], required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    contentType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true, select: false },
  },
  { timestamps: true },
);

export const StoredFile = model('StoredFile', storedFileSchema);
