import { env } from './env.js';
import { logger } from '../utils/logger.js';

/**
 * Weights for the explainable match score. They are normalised so they always
 * sum to 1. Override with the MATCH_WEIGHTS environment variable (JSON).
 */
export interface MatchWeights {
  title: number;
  skills: number;
  keywords: number;
  stipend: number;
  workMode: number;
  location: number;
  experience: number;
  type: number;
}

export const DEFAULT_WEIGHTS: MatchWeights = {
  title: 0.22,
  skills: 0.28,
  keywords: 0.1,
  stipend: 0.1,
  workMode: 0.1,
  location: 0.1,
  experience: 0.05,
  type: 0.05,
};

function normalise(w: MatchWeights): MatchWeights {
  const total = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  const out = { ...w };
  for (const k of Object.keys(out) as (keyof MatchWeights)[]) out[k] = out[k] / total;
  return out;
}

function load(): MatchWeights {
  if (!env.MATCH_WEIGHTS) return normalise(DEFAULT_WEIGHTS);
  try {
    const custom = JSON.parse(env.MATCH_WEIGHTS) as Partial<MatchWeights>;
    const merged = { ...DEFAULT_WEIGHTS };
    for (const k of Object.keys(DEFAULT_WEIGHTS) as (keyof MatchWeights)[]) {
      const v = custom[k];
      if (typeof v === 'number' && v >= 0) merged[k] = v;
    }
    return normalise(merged);
  } catch {
    logger.warn('MATCH_WEIGHTS is not valid JSON; using default weights');
    return normalise(DEFAULT_WEIGHTS);
  }
}

export const matchWeights = load();

/** Jobs scoring at or above this are counted as "relevant". */
export const RELEVANT_THRESHOLD = 50;
