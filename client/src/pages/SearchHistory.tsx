import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, CalendarClock, ChevronLeft, ChevronRight, History, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { SearchRecord } from '../lib/types';
import { formatDateTime } from '../lib/format';
import { Badge, Button, EmptyState, PageHeader, Skeleton } from '../components/ui';

export default function SearchHistory() {
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['searches', page], queryFn: async () => (await api.get<{ items: SearchRecord[]; total: number; pages: number }>('/searches', { params: { page } })).data });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/searches/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['searches'] });
      toast.success('Search removed from history');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      <PageHeader title="Search history" description="Every search you ran, when it ran, and what it found." />
      {q.isLoading && <Skeleton className="h-64" />}
      {q.data && !q.data.items.length && <EmptyState icon={<History className="size-6" />} title="No searches yet" action={<Link to="/search" className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white">Start a search</Link>} />}
      <div className="space-y-3">
        {q.data?.items.map((s) => {
          const ok = s.sources.filter((x) => x.status === 'ok').length;
          const failed = s.sources.filter((x) => x.status === 'error').length;
          return (
            <div key={s._id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-zinc-900">{formatDateTime(s.startedAt ?? s.createdAt)}</p>
                  <Badge tone={s.status === 'completed' ? 'green' : s.status === 'failed' ? 'red' : 'brand'}>{s.status}</Badge>
                  {s.trigger === 'scheduled' && <Badge icon={<CalendarClock className="size-3" />}>Scheduled</Badge>}
                </div>
                <p className="mt-1 truncate text-[13px] text-zinc-600">{s.roles.join(', ') || 'Based on CV skills'}</p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {ok} sources searched{failed ? ` · ${failed} failed` : ''} · {s.totals.unique} unique listings · {s.totals.relevant} relevant · {s.totals.newMatches} new
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link to={`/search/${s._id}`} className="inline-flex h-8 items-center rounded-lg px-2.5 text-[13px] font-medium text-zinc-600 hover:bg-zinc-100">Details</Link>
                {s.status === 'completed' && (
                  <Link to={`/results?search=${s._id}&view=all`} className="inline-flex h-8 items-center gap-1 rounded-lg bg-zinc-900 px-3 text-[13px] font-medium text-white hover:bg-zinc-800">
                    Results <ArrowRight className="size-3.5" />
                  </Link>
                )}
                {s.status !== 'running' && <Button size="sm" variant="ghost" aria-label="Delete" icon={<Trash2 className="size-4" />} onClick={() => del.mutate(s._id)} />}
              </div>
            </div>
          );
        })}
      </div>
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
