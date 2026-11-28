import { Schema, model, type InferSchemaType } from 'mongoose';

const educationSchema = new Schema(
  { institution: String, degree: String, field: String, startYear: String, endYear: String, score: String },
  { _id: false },
);
const experienceSchema = new Schema(
  { title: String, company: String, duration: String, description: String },
  { _id: false },
);
const projectSchema = new Schema({ name: String, description: String, technologies: [String] }, { _id: false });

const resumeSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    originalName: { type: String, required: true, maxlength: 255 },
    storedName: { type: String, required: true, select: false }, // file name inside private storage
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    extractedText: { type: String, default: '', select: false },
    textLength: { type: Number, default: 0 },
    analysis: {
      summary: { type: String, default: '' },
      skills: { type: [String], default: [] }, // technical skills (canonical names)
      softSkills: { type: [String], default: [] },
      education: { type: [educationSchema], default: [] },
      experience: { type: [experienceSchema], default: [] },
      projects: { type: [projectSchema], default: [] },
      qualifications: { type: [String], default: [] },
      keywords: { type: [String], default: [] },
      yearsOfExperience: { type: Number, default: 0 },
      analyzedBy: { type: String, enum: ['rules', 'ai'], default: 'rules' },
      analyzedAt: Date,
    },
    editedByUser: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export type ResumeData = InferSchemaType<typeof resumeSchema>;
export const Resume = model('Resume', resumeSchema);
