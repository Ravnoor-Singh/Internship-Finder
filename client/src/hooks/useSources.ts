import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { SourceInfo } from '../lib/types';

export interface SourcesResponse {
  sources: SourceInfo[];
  query: { variants: string[]; queries: string[] };
}

/**
 * The job-source catalogue with its health. Every page reads it through this
 * hook, so the cached value under ['sources'] always has the same shape
 * (pages that cached different shapes under one key crashed each other).
 */
export function useSources() {
  return useQuery({ queryKey: ['sources'], queryFn: async () => (await api.get<SourcesResponse>('/sources')).data });
}
