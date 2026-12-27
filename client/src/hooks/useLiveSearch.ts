import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { api } from '../lib/api';
import type { SearchRecord } from '../lib/types';

export const isFinished = (s: SearchRecord) => s.status === 'completed' || s.status === 'failed';

/** What the search is doing right now, in plain words. */
export function searchPhase(s: SearchRecord): string {
  if (s.status === 'failed') return 'Search stopped early';
  const ran = s.sources.filter((x) => x.mode !== 'external');
  if (isFinished(s)) return ran.some((x) => x.status === 'error') ? 'Search complete. Some sources were unavailable' : 'Search complete';
  const waiting = ran.filter((x) => x.status === 'pending' || x.status === 'running');
  if (ran.some((x) => x.status === 'ok')) return `Finding more internships: waiting for ${waiting.length === 1 ? waiting[0].name : `${waiting.length} sources`}`;
  return s.totals.cached ? 'Showing recent results while we check for new ones' : 'Checking the fast sources first';
}

/**
 * Follows one search. While it runs it is polled, and each time
 * more listings were stored the lists refetch in place, so new internships join
 * the current list without touching its filters, sorting or page.
 */
export function useLiveSearch(id: string | undefined) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['search', id],
    enabled: Boolean(id),
    queryFn: async () => (await api.get<{ search: SearchRecord }>(`/searches/${id}`)).data.search,
    // Quick until the first listings are there, then once a second. Stops once the search
    // has ended. After a failed request it slows down, and stops if nothing was ever loaded (the error state offers a retry).
    refetchInterval: ({ state }) => {
      if (state.data && isFinished(state.data)) return false;
      if (state.status === 'error') return state.data ? 5000 : false;
      return state.data?.totals.unique ? 1000 : 350;
    },
    retry: (count, err) => !(err instanceof AxiosError && err.response?.status === 404) && count < 2,
  });
  const s = q.data;
  const stamp = s && `${s._id} ${s.totals.unique} ${s.totals.relevant} ${s.status}`;
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!s || seen.current === stamp) return;
    const first = seen.current === undefined;
    seen.current = stamp;
    if (first) return; // the lists are loading for the first time anyway
    qc.invalidateQueries({ queryKey: ['matches'] });
    if (isFinished(s)) {
      // "me" as well: the onboarding step "Run your first search" is done.
      for (const key of ['dashboard', 'notifications', 'searches', 'me', 'sources']) qc.invalidateQueries({ queryKey: [key] });
    }
  }, [s, stamp, qc]);
  return q;
}
