import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Bookmark, BookmarkCheck, CheckCircle2, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Application, ApplicationStatus, Job, Match } from '../lib/types';
import { STATUS_LABEL, STATUS_ORDER, VERIFY_LABEL, WORK_MODE_LABEL, formatDate, formatDateTime, formatStipend, locationText } from '../lib/format';
import { Badge, Button, Card, CompanyLogo, Field, Input, ScoreRing, SectionTitle, Select, Skeleton, Textarea } from '../components/ui';

const COMPONENT_LABEL: Record<string, string> = {
  title: 'Job title relevance',
  skills: 'Technical skills',
  keywords: 'CV keyword similarity',
  stipend: 'Stipend',
  workMode: 'Work mode',
  location: 'Location / eligibility',
  experience: 'Experience level',
  type: 'Internship type',
};

interface Detail {
  job: Job;
  match: Match | null;
  saved: boolean;
  application: Application | null;
}

const toInput = (d?: string | null) => (d ? String(d).slice(0, 10) : '');

export default function JobDetails() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['job', id], queryFn: async () => (await api.get<Detail>(`/jobs/${id}`)).data });
  const [app, setApp] = useState({ status: 'interested' as ApplicationStatus, notes: '', appliedAt: '', interviewAt: '', followUpAt: '' });

  useEffect(() => {
    const a = q.data?.application;
    if (a) setApp({ status: a.status, notes: a.notes, appliedAt: toInput(a.appliedAt), interviewAt: toInput(a.interviewAt), followUpAt: toInput(a.followUpAt) });
  }, [q.data?.application]);

  const toggleSave = useMutation({
    mutationFn: async () => (q.data!.saved ? api.delete(`/saved/${id}`) : api.post(`/saved/${id}`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['job', id] });
      qc.invalidateQueries({ queryKey: ['saved'] });
      qc.invalidateQueries({ queryKey: ['matches'] });
      toast.success(q.data!.saved ? 'Removed from shortlist' : 'Saved to shortlist');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveApp = useMutation({
    mutationFn: async () => {
      if (q.data?.application) return api.patch(`/applications/${q.data.application._id}`, app);
      const r = await api.post<{ application: Application }>('/applications', { jobId: id, status: app.status, notes: app.notes });
      return api.patch(`/applications/${r.data.application._id}`, { appliedAt: app.appliedAt, interviewAt: app.interviewAt, followUpAt: app.followUpAt });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['job', id] });
      qc.invalidateQueries({ queryKey: ['applications'] });
      toast.success('Application tracking saved');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const verify = useMutation({
    mutationFn: async () => (await api.post(`/jobs/${id}/verify`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['job', id] });
      toast.success('Link checked');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <Skeleton className="h-[500px] w-full" />;
  if (!q.data) return <p className="text-sm text-zinc-600">This job could not be found.</p>;
  const { job: j, match: m, saved } = q.data;
  const v = j.verification;
  const breakdown = m?.breakdown ? Object.entries(m.breakdown).filter(([k]) => k in COMPONENT_LABEL) as [string, { score: number; weight: number; note: string }][] : [];

  return (
    <div>
      <Link to="/results" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-zinc-500 hover:text-zinc-900">
        <ArrowLeft className="size-4" /> Back to internships
      </Link>

      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <CompanyLogo name={j.company} src={j.companyLogo} size={56} />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">{j.title}</h1>
            <p className="mt-0.5 text-[15px] text-zinc-600">
              {j.companyUrl ? <a href={j.companyUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{j.company}</a> : j.company}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {j.isInternship && <Badge tone="brand">Internship</Badge>}
              <Badge>{WORK_MODE_LABEL[j.workMode]}</Badge>
              {j.remoteScope === 'worldwide' && <Badge tone="green">Open worldwide</Badge>}
              {j.employmentType && j.employmentType !== 'unknown' && j.employmentType !== 'internship' && <Badge>{j.employmentType}</Badge>}
            </div>
          </div>
          <div className="flex flex-row items-center gap-3 sm:flex-col sm:items-end">
            {m && <ScoreRing score={m.score} size={72} />}
            <div className="flex gap-2">
              <Button variant="secondary" icon={saved ? <BookmarkCheck className="size-4 text-brand-600" /> : <Bookmark className="size-4" />} loading={toggleSave.isPending} onClick={() => toggleSave.mutate()}>
                {saved ? 'Saved' : 'Save'}
              </Button>
              <a href={j.applyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white shadow-card hover:bg-brand-700">
                Apply <ExternalLink className="size-4" />
              </a>
            </div>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-zinc-100 pt-5 sm:grid-cols-3 lg:grid-cols-4">
          {[
            ['Stipend', formatStipend(j.stipend)],
            ['Location', locationText(j)],
            ['Country', j.countries.join(', ') || (j.remoteScope === 'worldwide' ? 'Anywhere' : 'Not stated')],
            ['Duration', j.duration || 'Not stated'],
            ['Experience', [j.experienceLevel && j.experienceLevel !== 'unknown' ? j.experienceLevel : '', j.experienceText].filter(Boolean).join(' · ') || 'Not stated'],
            ['Posted', formatDate(j.postedAt)],
            ['Deadline', formatDate(j.deadline)],
            ['Remote regions', j.remoteRegions?.join(', ') || '—'],
          ].map(([k, val]) => (
            <div key={k}>
              <dt className="text-xs text-zinc-500">{k}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words text-zinc-800">{val}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {m && (
            <Card className="p-5">
              <SectionTitle title={`${m.score}% match — why`} description="How the score is calculated. It is an estimate, not a guarantee of selection." />
              {m.reasons.length > 0 && (
                <ul className="mb-4 space-y-1.5">
                  {m.reasons.map((r) => (
                    <li key={r} className="flex items-start gap-2 text-sm text-zinc-700"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />{r}</li>
                  ))}
                </ul>
              )}
              {m.issues.length > 0 && (
                <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <p className="mb-1.5 text-[13px] font-semibold text-amber-900">Possible eligibility issues</p>
                  <ul className="space-y-1">
                    {m.issues.map((r) => <li key={r} className="flex items-start gap-2 text-[13px] text-amber-900"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{r}</li>)}
                  </ul>
                </div>
              )}
              <div className="space-y-3">
                {breakdown.map(([k, c]) => (
                  <div key={k}>
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="font-medium text-zinc-800">{COMPONENT_LABEL[k]}</span>
                      <span className="text-zinc-500 tabular-nums">{Math.round(c.score * 100)}% · weight {Math.round(c.weight * 100)}%</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.round(c.score * 100)}%` }} />
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">{c.note}</p>
                  </div>
                ))}
                {m.breakdown?.eligibilityFactor !== undefined && m.breakdown.eligibilityFactor < 1 && (
                  <p className="text-xs text-amber-700">An eligibility adjustment (×{m.breakdown.eligibilityFactor}) was applied because this role is above your experience level.</p>
                )}
              </div>
            </Card>
          )}

          <Card className="p-5">
            <SectionTitle title="Skills" />
            <div className="space-y-3">
              <div>
                <p className="mb-1.5 text-xs font-medium text-zinc-500">Required by the listing</p>
                <div className="flex flex-wrap gap-1.5">{j.skills.length ? j.skills.map((s) => <Badge key={s}>{s}</Badge>) : <span className="text-sm text-zinc-500">No specific skills named.</span>}</div>
              </div>
              {m && (
                <>
                  <div>
                    <p className="mb-1.5 text-xs font-medium text-zinc-500">Matching your CV</p>
                    <div className="flex flex-wrap gap-1.5">{m.matchingSkills.length ? m.matchingSkills.map((s) => <Badge key={s} tone="green">{s}</Badge>) : <span className="text-sm text-zinc-500">None</span>}</div>
                  </div>
                  <div>
                    <p className="mb-1.5 text-xs font-medium text-zinc-500">Missing from your CV</p>
                    <div className="flex flex-wrap gap-1.5">{m.missingSkills.length ? m.missingSkills.map((s) => <Badge key={s} tone="amber">{s}</Badge>) : <span className="text-sm text-zinc-500">None</span>}</div>
                  </div>
                </>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <SectionTitle title="Job description" description="As published by the source. Always confirm details on the original page." />
            <div className="text-sm leading-relaxed whitespace-pre-line text-zinc-700">{j.description || 'No description available. Open the original listing for details.'}</div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <SectionTitle title="Track this application" />
            <div className="space-y-3">
              <Field label="Status">
                <Select value={app.status} onChange={(e) => setApp({ ...app, status: e.target.value as ApplicationStatus })}>
                  {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Applied on"><Input type="date" value={app.appliedAt} onChange={(e) => setApp({ ...app, appliedAt: e.target.value })} /></Field>
                <Field label="Interview"><Input type="date" value={app.interviewAt} onChange={(e) => setApp({ ...app, interviewAt: e.target.value })} /></Field>
              </div>
              <Field label="Follow-up reminder" hint="You will get a notification on this date."><Input type="date" value={app.followUpAt} onChange={(e) => setApp({ ...app, followUpAt: e.target.value })} /></Field>
              <Field label="Notes"><Textarea rows={4} maxLength={5000} value={app.notes} onChange={(e) => setApp({ ...app, notes: e.target.value })} placeholder="Contacts, referral, what to prepare…" /></Field>
              <Button className="w-full" loading={saveApp.isPending} onClick={() => saveApp.mutate()}>
                {q.data.application ? 'Update tracking' : 'Start tracking'}
              </Button>
              {q.data.application && q.data.application.history.length > 0 && (
                <div className="border-t border-zinc-100 pt-3">
                  <p className="mb-1.5 text-xs font-medium text-zinc-500">History</p>
                  <ol className="space-y-1">
                    {q.data.application.history.map((h, i) => <li key={i} className="text-xs text-zinc-600">{formatDateTime(h.at)} — {STATUS_LABEL[h.status as ApplicationStatus] ?? h.status}</li>)}
                  </ol>
                </div>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <SectionTitle title="Application link" right={<ShieldCheck className="size-4 text-zinc-400" />} />
            <a href={j.applyUrl} target="_blank" rel="noopener noreferrer" className="block text-[13px] break-all text-brand-700 hover:underline">{j.applyUrl}</a>
            <div className="mt-3 flex items-center justify-between gap-2">
              <div>
                <Badge tone={v?.status === 'active' ? 'green' : v?.status === 'expired' ? 'red' : v?.status === 'possibly_expired' ? 'amber' : 'neutral'}>{VERIFY_LABEL[v?.status ?? 'unverified']}</Badge>
                <p className="mt-1 text-xs text-zinc-500">{v?.lastCheckedAt ? `Checked ${formatDateTime(v.lastCheckedAt)}` : 'Not checked yet'}</p>
              </div>
              <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} loading={verify.isPending} onClick={() => verify.mutate()}>Check now</Button>
            </div>
            {v?.note && <p className="mt-2 text-xs text-zinc-500">{v.note}</p>}
          </Card>

          <Card className="p-5">
            <SectionTitle title="Found on" description={j.sources.length > 1 ? 'This listing appeared on several sources and was merged.' : undefined} />
            <ul className="space-y-2">
              {j.sources.map((s, i) => (
                <li key={`${s.source}-${i}`} className="text-sm">
                  {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium text-zinc-800 hover:text-brand-700 hover:underline">{s.sourceName ?? s.source}</a> : <span className="font-medium text-zinc-800">{s.sourceName ?? s.source}</span>}
                  <span className="block text-xs text-zinc-500">First seen {formatDate(s.firstSeenAt)} · last seen {formatDate(s.lastSeenAt)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
