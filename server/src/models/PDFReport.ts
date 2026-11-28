import { Schema, model } from 'mongoose';

const pdfReportSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    filename: { type: String, required: true },
    storedName: { type: String, required: true, select: false },
    filters: { type: Schema.Types.Mixed, default: {} },
    jobCount: { type: Number, default: 0 },
    size: { type: Number, default: 0 },
    format: { type: String, enum: ['pdf', 'csv'], default: 'pdf' },
  },
  { timestamps: true },
);
pdfReportSchema.index({ user: 1, createdAt: -1 });

export const PDFReport = model('PDFReport', pdfReportSchema);
