import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage } from '../lib/api';
import type { Match } from '../lib/types';

/** Save / unsave and exclude / restore with optimistic list updates. */
export function useJobActions() {
  const qc = useQueryClient();
  // Only list pages hold `items`: other queries under ['matches'] (the filter facets) must be left alone,
  // otherwise the optimistic update throws and the request is never sent.
  const patchLists = (jobId: string, patch: Partial<Match>) => {
    qc.setQueriesData<{ items?: Match[] }>({ queryKey: ['matches'] }, (old) =>
      old && Array.isArray(old.items) ? { ...old, items: old.items.map((m) => (m.job._id === jobId ? { ...m, ...patch } : m)) } : old,
    );
  };
  const save = useMutation({
    mutationFn: async (m: Match) => {
      if (m.saved) await api.delete(`/saved/${m.job._id}`);
      else await api.post(`/saved/${m.job._id}`);
      return !m.saved;
    },
    onMutate: (m) => patchLists(m.job._id, { saved: !m.saved }),
    onSuccess: (saved) => {
      toast.success(saved ? 'Saved to your shortlist' : 'Removed from shortlist');
      qc.invalidateQueries({ queryKey: ['saved'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e, m) => {
      patchLists(m.job._id, { saved: m.saved });
      toast.error(errorMessage(e));
    },
  });
  const exclude = useMutation({
    mutationFn: async (m: Match) => {
      if (m.excluded) await api.delete(`/matches/${m.job._id}/exclude`);
      else await api.post(`/matches/${m.job._id}/exclude`);
      return !m.excluded;
    },
    onSuccess: (excluded) => {
      toast.success(excluded ? 'Hidden from results' : 'Restored');
      qc.invalidateQueries({ queryKey: ['matches'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { save, exclude };
}
