import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bookmark, BookmarkX, ExternalLink, FileDown, ListPlus } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { ApplicationStatus, Job } from '../lib/types';
import { STATUS_LABEL, WORK_MODE_LABEL, daysUntil, formatDate, formatStipend, locationText } from '../lib/format';
import { Badge, Button, CompanyLogo, EmptyState, ErrorState, ExternalButton, LinkButton, PageHeader, PageSkeleton, ScoreRing } from '../components/ui';

interface SavedItem {
  _id: string;
  job: Job;
  note: string;
  createdAt: string;
  match: { score: number; matchingSkills: string[]; missingSkills: string[] } | null;
  applicationStatus: ApplicationStatus | null;
}

export default function Saved() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['saved'], queryFn: async () => (await api.get<{ items: SavedItem[] }>('/saved')).data.items });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['saved'] });
    qc.invalidateQueries({ queryKey: ['matches'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const remove = useMutation({
    mutationFn: (jobId: string) => api.delete(`/saved/${jobId}`),
    onSuccess: (_r, jobId) => {
      refresh();
      toast.success('Removed from your shortlist', {
        action: { label: 'Undo', onClick: () => api.post(`/saved/${jobId}`).then(refresh).catch((e) => toast.error(errorMessage(e))) },
      });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const track = useMutation({
    mutationFn: (jobId: string) => api.post('/applications', { jobId, status: 'interested' }),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ['applications'] });
      toast.success('Added to your applications');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  // Soonest deadline first, then most recently saved.
  const items = [...(q.data ?? [])].sort((a, b) => {
    const da = a.job.deadline ? new Date(a.job.deadline).getTime() : Infinity;
    const db = b.job.deadline ? new Date(b.job.deadline).getTime() : Infinity;
    return da - db || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return (
    <div>
      <PageHeader
        title="Saved internships"
        description="Your shortlist, soonest deadline first. Track the ones you apply to."
        actions={q.data?.length ? <LinkButton to="/reports?scope=shortlisted" variant="secondary" icon={<FileDown className="size-4" aria-hidden />}>PDF of shortlist</LinkButton> : undefined}
      />
      {q.isLoading ? (
        <PageSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState title="Could not load your saved internships" error={q.error} onRetry={() => void q.refetch()} />
      ) : !items.length ? (
        <EmptyState icon={<Bookmark className="size-6" />} title="Nothing saved yet" description="Press Save on any internship to add it to your shortlist." action={<LinkButton to="/results">Browse internships</LinkButton>} />
      ) : (
        <ul className="card divide-y divide-zinc-100">
          {items.map((s) => {
            const due = daysUntil(s.job.deadline);
            return (
              <li key={s._id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <CompanyLogo name={s.job.company} src={s.job.companyLogo} size={40} />
                  <div className="min-w-0">
                    <Link to={`/jobs/${s.job._id}`} className="block truncate text-sm font-semibold text-zinc-900 hover:text-brand-700">{s.job.title}</Link>
                    <p className="truncate text-xs text-zinc-500">
                      {s.job.company} · {WORK_MODE_LABEL[s.job.workMode]} · {locationText(s.job)} · {formatStipend(s.job.stipend)}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {s.applicationStatus && <Badge tone="blue">{STATUS_LABEL[s.applicationStatus]}</Badge>}
                      {s.job.deadline && (
                        <Badge tone={due !== null && due < 0 ? 'red' : due !== null && due <= 7 ? 'amber' : 'neutral'}>
                          {due !== null && due < 0 ? `Closed ${formatDate(s.job.deadline)}` : `Apply by ${formatDate(s.job.deadline)}`}
                        </Badge>
                      )}
                      <span className="text-[11px] text-zinc-400">Saved {formatDate(s.createdAt)}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:shrink-0">
                  {s.match && <ScoreRing score={s.match.score} size={42} />}
                  {!s.applicationStatus && (
                    <Button size="sm" variant="secondary" icon={<ListPlus className="size-3.5" aria-hidden />} loading={track.isPending && track.variables === s.job._id} onClick={() => track.mutate(s.job._id)}>
                      Track
                    </Button>
                  )}
                  <ExternalButton href={s.job.applyUrl} variant="dark" size="sm" icon={<ExternalLink className="size-3.5" aria-hidden />}>
                    Apply
                  </ExternalButton>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${s.job.title} from saved`} icon={<BookmarkX className="size-4" aria-hidden />} onClick={() => remove.mutate(s.job._id)} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
