import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bookmark, ExternalLink, FileDown, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { ApplicationStatus, Job } from '../lib/types';
import { STATUS_LABEL, WORK_MODE_LABEL, formatDate, formatStipend, locationText } from '../lib/format';
import { Badge, Button, CompanyLogo, EmptyState, PageHeader, ScoreRing, Skeleton } from '../components/ui';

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
  const remove = useMutation({
    mutationFn: (jobId: string) => api.delete(`/saved/${jobId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['saved'] });
      qc.invalidateQueries({ queryKey: ['matches'] });
      toast.success('Removed from shortlist');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const track = useMutation({
    mutationFn: (jobId: string) => api.post('/applications', { jobId, status: 'interested' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['saved'] });
      qc.invalidateQueries({ queryKey: ['applications'] });
      toast.success('Added to My Applications');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div>
      <PageHeader
        title="Saved internships"
        description="Your shortlist. Generate a PDF of just these from the report page."
        actions={q.data?.length ? <Link to="/reports?scope=shortlisted" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 shadow-card hover:bg-zinc-50"><FileDown className="size-4" /> PDF of shortlist</Link> : undefined}
      />
      {q.isLoading && <Skeleton className="h-64" />}
      {q.data && !q.data.length && <EmptyState icon={<Bookmark className="size-6" />} title="Nothing saved yet" description="Click Save on any internship to add it here." action={<Link to="/results" className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white">Browse internships</Link>} />}
      <div className="card divide-y divide-zinc-100 overflow-hidden">
        {q.data?.map((s) => (
          <div key={s._id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <CompanyLogo name={s.job.company} src={s.job.companyLogo} size={40} />
              <div className="min-w-0">
                <Link to={`/jobs/${s.job._id}`} className="block truncate text-sm font-semibold text-zinc-900 hover:text-brand-700">{s.job.title}</Link>
                <p className="truncate text-xs text-zinc-500">{s.job.company} · {WORK_MODE_LABEL[s.job.workMode]} · {locationText(s.job)} · {formatStipend(s.job.stipend)}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {s.applicationStatus && <Badge tone="blue">{STATUS_LABEL[s.applicationStatus]}</Badge>}
                  {s.job.deadline && <Badge tone="amber">Apply by {formatDate(s.job.deadline)}</Badge>}
                  <span className="text-[11px] text-zinc-400">Saved {formatDate(s.createdAt)}</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {s.match && <ScoreRing score={s.match.score} size={42} />}
              {!s.applicationStatus && <Button size="sm" variant="secondary" loading={track.isPending && track.variables === s.job._id} onClick={() => track.mutate(s.job._id)}>Track</Button>}
              <a href={s.job.applyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-[13px] font-medium text-white hover:bg-zinc-800">Apply <ExternalLink className="size-3.5" /></a>
              <Button size="sm" variant="ghost" aria-label="Remove" icon={<Trash2 className="size-4" />} onClick={() => remove.mutate(s.job._id)} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
