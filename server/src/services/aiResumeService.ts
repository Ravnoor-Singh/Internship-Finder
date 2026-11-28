import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { canonicalSkill } from './skills.js';
import type { ResumeAnalysis } from './resumeAnalyzer.js';

/**
 * Optional AI enhancer for CV analysis. Only runs when AI_API_KEY is set.
 * If anything goes wrong, the caller keeps the rule-based analysis.
 */
const AiResumeSchema = z.object({
  summary: z.string(),
  technicalSkills: z.array(z.string()),
  softSkills: z.array(z.string()),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      field: z.string(),
      startYear: z.string(),
      endYear: z.string(),
      score: z.string(),
    }),
  ),
  experience: z.array(
    z.object({ title: z.string(), company: z.string(), duration: z.string(), description: z.string() }),
  ),
  projects: z.array(z.object({ name: z.string(), description: z.string(), technologies: z.array(z.string()) })),
  qualifications: z.array(z.string()),
  yearsOfExperience: z.number(),
});

let client: Anthropic | null = null;

export function aiEnabled(): boolean {
  return Boolean(env.AI_API_KEY);
}

export async function analyzeResumeWithAi(text: string, base: ResumeAnalysis): Promise<ResumeAnalysis | null> {
  if (!aiEnabled()) return null;
  client ??= new Anthropic({ apiKey: env.AI_API_KEY, timeout: 90_000, maxRetries: 1 });

  try {
    const response = await client.beta.messages.parse({
      model: env.AI_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: zodOutputFormat(AiResumeSchema) },
      system:
        'You extract structured data from a CV for an internship-matching tool. Use only information present in the CV. ' +
        'Use empty strings or empty arrays when a field is not stated. Do not invent employers, dates, grades or skills.',
      messages: [{ role: 'user', content: `<cv>\n${text}\n</cv>\n\nExtract the CV into the required JSON structure.` }],
    });

    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      logger.warn(`AI resume analysis returned no usable output (stop_reason=${response.stop_reason})`);
      return null;
    }
    const out = response.parsed_output;
    // Merge with the dictionary skills so canonical names stay consistent for matching.
    const skills = [...new Set([...base.skills, ...out.technicalSkills.map(canonicalSkill)])].filter(Boolean);
    return {
      summary: out.summary || base.summary,
      skills,
      softSkills: out.softSkills.length ? out.softSkills : base.softSkills,
      education: out.education.length ? out.education : base.education,
      experience: out.experience.length ? out.experience : base.experience,
      projects: out.projects.length
        ? out.projects.map((p) => ({ ...p, technologies: p.technologies.map(canonicalSkill) }))
        : base.projects,
      qualifications: out.qualifications.length ? out.qualifications : base.qualifications,
      keywords: base.keywords,
      yearsOfExperience: Number.isFinite(out.yearsOfExperience) ? out.yearsOfExperience : base.yearsOfExperience,
      analyzedBy: 'ai',
    };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) logger.warn('AI_API_KEY was rejected; using rule-based analysis');
    else if (err instanceof Anthropic.RateLimitError) logger.warn('AI rate limited; using rule-based analysis');
    else if (err instanceof Anthropic.APIError) logger.warn(`AI API error ${err.status}; using rule-based analysis`);
    else logger.warn('AI resume analysis failed; using rule-based analysis:', (err as Error).message);
    return null;
  }
}
