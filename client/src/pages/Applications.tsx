import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BellRing, BriefcaseBusiness, CalendarDays, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Application, ApplicationStatus } from '../lib/types';
import { STATUS_LABEL, STATUS_ORDER, formatDate } from '../lib/format';
import { Badge, Button, CompanyLogo, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Tabs, Textarea } from '../components/ui';

const TONE: Record<ApplicationStatus, 'neutral' | 'brand' | 'blue' | 'green' | 'red' | 'amber'> = {
  saved: 'neutral', interested: 'brand', applied: 'blue', interview_scheduled: 'amber', interviewing: 'amber', offer_received: 'green', rejected: 'red', not_interested: 'neutral',
};
const toInput = (d?: string | null) => (d ? String(d).slice(0, 10) : '');

export default function Applications() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'active' | 'all' | 'closed'>('active');
  const [edit, setEdit] = useState<Application | null>(null);
  const [form, setForm] = useState({ status: 'interested' as ApplicationStatus, notes: '', appliedAt: '', interviewAt: '', followUpAt: '' });
  const q = useQuery({ queryKey: ['applications'], queryFn: async () => (await api.get<{ items: Application[] }>('/applications')).data.items });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.patch(`/applications/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['applications'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setEdit(null);
      toast.success('Updated');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/applications/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['applications'] });
      toast.success('Removed from tracker');
    },
  });

  const closed: ApplicationStatus[] = ['rejected', 'not_interested', 'offer_received'];
  const items = (q.data ?? []).filter((a) => (filter === 'all' ? true : filter === 'closed' ? closed.includes(a.status) : !closed.includes(a.status)));

  return (
    <div>
      <PageHeader title="My applications" description="Track every internship from interest to offer. Set follow-up dates to get reminders." />
      <div className="mb-4">
        <Tabs value={filter} onChange={setFilter} tabs={[{ value: 'active', label: 'In progress', count: (q.data ?? []).filter((a) => !closed.includes(a.status)).length }, { value: 'closed', label: 'Closed', count: (q.data ?? []).filter((a) => closed.includes(a.status)).length }, { value: 'all', label: 'All', count: q.data?.length ?? 0 }]} />
      </div>
      {q.isLoading && <Skeleton className="h-64" />}
      {q.data && !q.data.length && <EmptyState icon={<BriefcaseBusiness className="size-6" />} title="No applications tracked yet" description='Open any internship and use "Track this application", or click Track on a saved internship.' action={<Link to="/saved" className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white">Go to saved</Link>} />}

      {items.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-zinc-100 bg-zinc-50/70 text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Internship</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Applied</th>
                <th className="px-4 py-2.5 font-medium">Interview</th>
                <th className="px-4 py-2.5 font-medium">Follow up</th>
                <th className="px-4 py-2.5 font-medium">Match</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {items.map((a) => {
                const overdue = a.followUpAt && new Date(a.followUpAt) < new Date() && !closed.includes(a.status);
                return (
                  <tr key={a._id} className="hover:bg-zinc-50/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <CompanyLogo name={a.job.company} src={a.job.companyLogo} size={32} />
                        <div className="min-w-0">
                          <Link to={`/jobs/${a.job._id}`} className="block max-w-64 truncate font-medium text-zinc-900 hover:text-brand-700">{a.job.title}</Link>
                          <p className="max-w-64 truncate text-xs text-zinc-500">{a.job.company}</p>
                          {a.notes && <p className="max-w-64 truncate text-xs text-zinc-400">{a.notes}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Select aria-label="Status" value={a.status} onChange={(e) => update.mutate({ id: a._id, body: { status: e.target.value } })} className="h-8 w-44 py-1 text-[13px]">
                        {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                      </Select>
                    </td>
                    <td className="px-4 py-3 text-zinc-600">{formatDate(a.appliedAt)}</td>
                    <td className="px-4 py-3 text-zinc-600">{a.interviewAt ? <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5 text-zinc-400" />{formatDate(a.interviewAt)}</span> : '—'}</td>
                    <td className="px-4 py-3">{a.followUpAt ? <Badge tone={overdue ? 'red' : 'neutral'} icon={<BellRing className="size-3" />}>{formatDate(a.followUpAt)}</Badge> : <span className="text-zinc-400">—</span>}</td>
                    <td className="px-4 py-3">{a.match ? <Badge tone={TONE[a.status] === 'red' ? 'neutral' : 'brand'}>{a.match.score}%</Badge> : '—'}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <a href={a.job.applyUrl} target="_blank" rel="noopener noreferrer" aria-label="Open listing" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"><ExternalLink className="size-4" /></a>
                        <button aria-label="Edit" className="cursor-pointer rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" onClick={() => { setEdit(a); setForm({ status: a.status, notes: a.notes, appliedAt: toInput(a.appliedAt), interviewAt: toInput(a.interviewAt), followUpAt: toInput(a.followUpAt) }); }}><Pencil className="size-4" /></button>
                        <button aria-label="Remove" className="cursor-pointer rounded-md p-1.5 text-zinc-500 hover:bg-red-50 hover:text-red-600" onClick={() => del.mutate(a._id)}><Trash2 className="size-4" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? edit.job.title : ''} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={update.isPending} onClick={() => edit && update.mutate({ id: edit._id, body: form })}>Save</Button></>}>
        <div className="space-y-3">
          <Field label="Status">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ApplicationStatus })}>
              {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Applied"><Input type="date" value={form.appliedAt} onChange={(e) => setForm({ ...form, appliedAt: e.target.value })} /></Field>
            <Field label="Interview"><Input type="date" value={form.interviewAt} onChange={(e) => setForm({ ...form, interviewAt: e.target.value })} /></Field>
            <Field label="Follow up"><Input type="date" value={form.followUpAt} onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><Textarea rows={4} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}
