import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, CalendarClock, ChevronLeft, ChevronRight, History, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { SearchRecord } from '../lib/types';
import { formatDateTime } from '../lib/format';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, LinkButton, PageHeader, PageSkeleton } from '../components/ui';

export default function SearchHistory() {
  const [page, setPage] = useState(1);
  const [remove, setRemove] = useState<SearchRecord | null>(null);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['searches', page], queryFn: async () => (await api.get<{ items: SearchRecord[]; total: number; pages: number }>('/searches', { params: { page } })).data });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/searches/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['searches'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setRemove(null);
      toast.success('Search removed from history');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      <PageHeader title="Search history" description="Every search you ran, when it ran, and what it found." />
      {q.isLoading && <PageSkeleton rows={3} />}
      {q.isError && <ErrorState title="Could not load your search history" error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && !q.data.items.length && <EmptyState icon={<History className="size-6" />} title="No searches yet" description="Each search you run, manual or scheduled, is listed here with what it found." action={<LinkButton to="/search">Start a search</LinkButton>} />}
      <div className="space-y-3">
        {q.data?.items.map((s) => {
          const ok = s.sources.filter((x) => x.status === 'ok').length;
          const failed = s.sources.filter((x) => x.status === 'error').length;
          return (
            <div key={s._id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-zinc-900">{formatDateTime(s.startedAt ?? s.createdAt)}</p>
                  <Badge tone={s.status === 'completed' ? (failed ? 'amber' : 'green') : s.status === 'failed' ? 'red' : 'brand'}>
                    {s.status === 'completed' ? (failed ? 'Finished, some sources failed' : 'Finished') : s.status === 'failed' ? 'Did not finish' : 'Running'}
                  </Badge>
                  {s.trigger === 'scheduled' && <Badge icon={<CalendarClock className="size-3" />}>Scheduled</Badge>}
                </div>
                <p className="mt-1 truncate text-[13px] text-zinc-600">{s.roles.join(', ') || 'Based on CV skills'}</p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {ok} sources searched{failed ? ` · ${failed} failed` : ''} · {s.totals.unique} unique listings · {s.totals.relevant} relevant · {s.totals.newMatches} new
                </p>
              </div>
              <div className="flex items-center gap-2">
                <LinkButton to={`/search/${s._id}`} size="sm" variant="ghost">Details</LinkButton>
                {s.status === 'completed' && (
                  <LinkButton to={`/results?search=${s._id}&view=all`} size="sm" variant="dark" className="flex-row-reverse" icon={<ArrowRight className="size-3.5" aria-hidden />}>
                    Results
                  </LinkButton>
                )}
                {s.status !== 'running' && <Button size="sm" variant="ghost" aria-label={`Delete the search from ${formatDateTime(s.startedAt ?? s.createdAt)}`} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemove(s)} />}
              </div>
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={!!remove}
        onClose={() => setRemove(null)}
        onConfirm={() => remove && del.mutate(remove._id)}
        loading={del.isPending}
        title="Delete this search from your history?"
        description="The internships it found stay in your results. Only this history entry is removed."
      />
      {q.data && q.data.pages > 1 && (
        <div className="mt-4 flex items-center justify-between">
          <Button size="sm" variant="secondary" icon={<ChevronLeft className="size-4" />} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-[13px] text-zinc-500">Page {page} of {q.data.pages}</span>
          <Button size="sm" variant="secondary" disabled={page >= q.data.pages} onClick={() => setPage(page + 1)}>Next <ChevronRight className="size-4" /></Button>
        </div>
      )}
    </div>
  );
}
