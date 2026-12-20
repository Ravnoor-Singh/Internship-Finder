import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import clsx from 'clsx';
import { BellRing, BriefcaseBusiness, CalendarDays, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Application, ApplicationStatus } from '../lib/types';
import { STATUS_LABEL, STATUS_ORDER, formatDate, safeHref } from '../lib/format';
import { Badge, Button, CompanyLogo, ConfirmDialog, EmptyState, ErrorState, Field, Input, LinkButton, Modal, PageHeader, PageSkeleton, Select, Textarea } from '../components/ui';

const CLOSED: ApplicationStatus[] = ['rejected', 'not_interested', 'offer_received'];
type Stage = 'all' | 'interested' | 'applied' | 'interviewing' | 'offers' | 'closed';
const STAGES: { value: Stage; label: string; statuses: ApplicationStatus[] | null; dot: string }[] = [
  { value: 'all', label: 'All', statuses: null, dot: 'bg-zinc-900' },
  { value: 'interested', label: 'Interested', statuses: ['saved', 'interested'], dot: 'bg-zinc-400' },
  { value: 'applied', label: 'Applied', statuses: ['applied'], dot: 'bg-sky-500' },
  { value: 'interviewing', label: 'Interviewing', statuses: ['interview_scheduled', 'interviewing'], dot: 'bg-amber-500' },
  { value: 'offers', label: 'Offers', statuses: ['offer_received'], dot: 'bg-emerald-500' },
  { value: 'closed', label: 'Closed', statuses: ['rejected', 'not_interested'], dot: 'bg-red-400' },
];
const TONE: Record<ApplicationStatus, 'neutral' | 'brand' | 'blue' | 'green' | 'red' | 'amber'> = {
  saved: 'neutral', interested: 'brand', applied: 'blue', interview_scheduled: 'amber', interviewing: 'amber', offer_received: 'green', rejected: 'red', not_interested: 'neutral',
};
const toInput = (d?: string | null) => (d ? String(d).slice(0, 10) : '');

export default function Applications() {
  const qc = useQueryClient();
  const [stage, setStage] = useState<Stage>('all');
  const [edit, setEdit] = useState<Application | null>(null);
  const [remove, setRemove] = useState<Application | null>(null);
  const [form, setForm] = useState({ status: 'interested' as ApplicationStatus, notes: '', appliedAt: '', interviewAt: '', followUpAt: '' });
  const q = useQuery({ queryKey: ['applications'], queryFn: async () => (await api.get<{ items: Application[] }>('/applications')).data.items });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['applications'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['saved'] });
  };
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.patch(`/applications/${id}`, body),
    onSuccess: (_r, v) => {
      refresh();
      if (edit && v.id === edit._id) setEdit(null);
      toast.success('Application updated');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/applications/${id}`),
    onSuccess: () => {
      refresh();
      setRemove(null);
      toast.success('Removed from your tracker');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const all = q.data ?? [];
  const count = (s: (typeof STAGES)[number]) => (s.statuses ? all.filter((a) => s.statuses!.includes(a.status)).length : all.length);
  const current = STAGES.find((s) => s.value === stage)!;
  const items = all.filter((a) => !current.statuses || current.statuses.includes(a.status));
  const openEdit = (a: Application) => {
    setEdit(a);
    setForm({ status: a.status, notes: a.notes, appliedAt: toInput(a.appliedAt), interviewAt: toInput(a.interviewAt), followUpAt: toInput(a.followUpAt) });
  };

  return (
    <div>
      <PageHeader title="Applications" description="Every internship you are pursuing, from interest to offer. Set follow-up dates to get reminders." />

      {q.isLoading ? (
        <PageSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState title="Could not load your applications" error={q.error} onRetry={() => void q.refetch()} />
      ) : !all.length ? (
        <EmptyState
          icon={<BriefcaseBusiness className="size-6" />}
          title="No applications tracked yet"
          description='Open any internship and choose "Track this application", or press Track on a saved internship.'
          action={
            <>
              <LinkButton to="/saved">Go to saved</LinkButton>
              <LinkButton to="/results" variant="secondary">Browse internships</LinkButton>
            </>
          }
        />
      ) : (
        <>
          <div role="tablist" aria-label="Application stage" className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {STAGES.map((s) => (
              <button
                key={s.value}
                type="button"
                role="tab"
                aria-selected={stage === s.value}
                onClick={() => setStage(s.value)}
                className={clsx('card cursor-pointer px-3 py-2.5 text-left transition', stage === s.value ? 'border-zinc-900 ring-1 ring-zinc-900' : 'hover:border-zinc-300')}
              >
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500">
                  <span className={clsx('size-2 rounded-full', s.dot)} aria-hidden />
                  {s.label}
                </span>
                <span className="mt-0.5 block text-lg font-semibold text-zinc-900 tabular-nums">{count(s)}</span>
              </button>
            ))}
          </div>

          {!items.length ? (
            <p className="card px-4 py-10 text-center text-sm text-zinc-500">No applications at this stage.</p>
          ) : (
            <ul className="card divide-y divide-zinc-100">
              {items.map((a) => {
                const overdue = a.followUpAt && new Date(a.followUpAt) < new Date() && !CLOSED.includes(a.status);
                const apply = safeHref(a.job.applyUrl);
                return (
                  <li key={a._id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <CompanyLogo name={a.job.company} src={a.job.companyLogo} size={40} />
                      <div className="min-w-0">
                        <Link to={`/jobs/${a.job._id}`} className="block truncate text-sm font-semibold text-zinc-900 hover:text-brand-700">{a.job.title}</Link>
                        <p className="truncate text-xs text-zinc-500">{a.job.company}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone={TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                          {a.appliedAt && <span className="text-xs text-zinc-500">Applied {formatDate(a.appliedAt)}</span>}
                          {a.interviewAt && <Badge tone="amber" icon={<CalendarDays className="size-3" aria-hidden />}>Interview {formatDate(a.interviewAt)}</Badge>}
                          {a.followUpAt && <Badge tone={overdue ? 'red' : 'neutral'} icon={<BellRing className="size-3" aria-hidden />}>{overdue ? 'Follow-up overdue' : `Follow up ${formatDate(a.followUpAt)}`}</Badge>}
                          {a.match && <span className="text-xs text-zinc-500">{a.match.score}% match</span>}
                        </div>
                        {a.notes && <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{a.notes}</p>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 md:shrink-0">
                      <label className="sr-only" htmlFor={`status-${a._id}`}>Status of {a.job.title}</label>
                      <Select id={`status-${a._id}`} value={a.status} disabled={update.isPending && update.variables?.id === a._id} onChange={(e) => update.mutate({ id: a._id, body: { status: e.target.value } })} className="h-8 w-44 py-1 text-[13px]">
                        {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                      </Select>
                      {apply && (
                        <a href={apply} target="_blank" rel="noopener noreferrer" aria-label={`Open the listing for ${a.job.title} (new tab)`} className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
                          <ExternalLink className="size-4" aria-hidden />
                        </a>
                      )}
                      <button type="button" aria-label={`Edit dates and notes for ${a.job.title}`} className="cursor-pointer rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" onClick={() => openEdit(a)}>
                        <Pencil className="size-4" aria-hidden />
                      </button>
                      <button type="button" aria-label={`Remove ${a.job.title} from the tracker`} className="cursor-pointer rounded-md p-1.5 text-zinc-500 hover:bg-red-50 hover:text-red-600" onClick={() => setRemove(a)}>
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit ? edit.job.title : ''}
        description={edit?.job.company}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
            <Button loading={update.isPending} onClick={() => edit && update.mutate({ id: edit._id, body: form })}>Save</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Status">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ApplicationStatus })}>
              {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Applied"><Input type="date" value={form.appliedAt} onChange={(e) => setForm({ ...form, appliedAt: e.target.value })} /></Field>
            <Field label="Interview"><Input type="date" value={form.interviewAt} onChange={(e) => setForm({ ...form, interviewAt: e.target.value })} /></Field>
            <Field label="Follow up" hint="Sends a reminder"><Input type="date" value={form.followUpAt} onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><Textarea rows={4} maxLength={5000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!remove}
        onClose={() => setRemove(null)}
        onConfirm={() => remove && del.mutate(remove._id)}
        loading={del.isPending}
        title="Remove from tracker?"
        confirmLabel="Remove"
        description={<>This removes the status, dates, notes and history you recorded for <span className="font-medium text-zinc-800">{remove?.job.title}</span>. The internship itself stays in your results.</>}
      />
    </div>
  );
}
