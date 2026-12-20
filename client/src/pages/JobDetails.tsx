import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { toast } from 'sonner';
import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, Bookmark, BookmarkCheck, CheckCircle2, ExternalLink, Info, RefreshCw, SearchX, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Application, ApplicationStatus, Job, Match } from '../lib/types';
import { STATUS_LABEL, STATUS_ORDER, VERIFY_LABEL, WORK_MODE_LABEL, daysUntil, formatDate, formatDateTime, formatStipend, locationText, safeHref } from '../lib/format';
import { Badge, Button, Card, CompanyLogo, EmptyState, ErrorState, ExternalButton, Field, Input, LinkButton, PageSkeleton, ProgressBar, ScoreRing, SectionTitle, Select, Textarea } from '../components/ui';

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

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 1400;
  return (
    <div>
      <div className={clsx('relative text-sm leading-relaxed break-words whitespace-pre-line text-zinc-700', long && !open && 'max-h-80 overflow-hidden')}>
        {text}
        {long && !open && <div aria-hidden className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-white" />}
      </div>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="link mt-2 cursor-pointer text-[13px]">
          {open ? 'Show less' : 'Show the full description'}
        </button>
      )}
    </div>
  );
}

export default function JobDetails() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['job', id],
    queryFn: async () => (await api.get<Detail>(`/jobs/${id}`)).data,
    retry: (n, e) => !(e instanceof AxiosError && e.response?.status === 404) && n < 1,
  });
  const [app, setApp] = useState({ status: 'interested' as ApplicationStatus, notes: '', appliedAt: '', interviewAt: '', followUpAt: '' });

  useEffect(() => {
    const a = q.data?.application;
    if (a) setApp({ status: a.status, notes: a.notes, appliedAt: toInput(a.appliedAt), interviewAt: toInput(a.interviewAt), followUpAt: toInput(a.followUpAt) });
  }, [q.data?.application]);

  const refreshLists = () => {
    qc.invalidateQueries({ queryKey: ['job', id] });
    qc.invalidateQueries({ queryKey: ['saved'] });
    qc.invalidateQueries({ queryKey: ['matches'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const toggleSave = useMutation({
    mutationFn: async (wasSaved: boolean) => {
      await (wasSaved ? api.delete(`/saved/${id}`) : api.post(`/saved/${id}`));
      return !wasSaved;
    },
    onSuccess: (saved) => {
      refreshLists();
      toast.success(saved ? 'Saved to your shortlist' : 'Removed from your shortlist');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveApp = useMutation({
    mutationFn: async () => {
      if (q.data?.application) return api.patch(`/applications/${q.data.application._id}`, app);
      const r = await api.post<{ application: Application }>('/applications', { jobId: id, status: app.status, notes: app.notes });
      // Send only the dates the user filled in: an empty field would erase the applied date
      // the server records when an application starts as "Applied".
      const dates = Object.fromEntries((['appliedAt', 'interviewAt', 'followUpAt'] as const).filter((k) => app[k]).map((k) => [k, app[k]]));
      return Object.keys(dates).length ? api.patch(`/applications/${r.data.application._id}`, dates) : r;
    },
    onSuccess: () => {
      refreshLists();
      qc.invalidateQueries({ queryKey: ['applications'] });
      toast.success(q.data?.application ? 'Application updated' : 'Now tracking this application');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const verify = useMutation({
    mutationFn: async () => (await api.post<{ verification: Job['verification'] }>(`/jobs/${id}/verify`)).data,
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['job', id] });
      toast.success(`Link checked: ${VERIFY_LABEL[r.verification?.status ?? 'unverified'].toLowerCase()}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const back = () => (window.history.length > 1 ? nav(-1) : nav('/results'));

  if (q.isLoading) return <PageSkeleton rows={3} />;
  if (q.isError && q.error instanceof AxiosError && q.error.response?.status === 404) {
    return (
      <EmptyState
        icon={<SearchX className="size-6" />}
        title="Internship not found"
        description="It may have been removed, or it belongs to someone else's private import."
        action={<LinkButton to="/results">Back to internships</LinkButton>}
      />
    );
  }
  if (q.isError || !q.data) return <ErrorState title="Could not load this internship" error={q.error} onRetry={() => void q.refetch()} />;

  const { job: j, match: m, saved } = q.data;
  const v = j.verification;
  const breakdown = m?.breakdown ? (Object.entries(m.breakdown).filter(([k]) => k in COMPONENT_LABEL) as [string, { score: number; weight: number; note: string }][]) : [];
  const due = daysUntil(j.deadline);
  const apply = safeHref(j.applyUrl);
  const facts: [string, string][] = [
    ['Stipend', formatStipend(j.stipend)],
    ['Work mode', `${WORK_MODE_LABEL[j.workMode]}${j.remoteScope === 'worldwide' ? ' · open worldwide' : ''}`],
    ['Location', locationText(j)],
    ['Country', j.countries.join(', ') || (j.remoteScope === 'worldwide' ? 'Anywhere' : 'Not stated')],
    ['Duration', j.duration || 'Not stated'],
    ['Experience', [j.experienceLevel && j.experienceLevel !== 'unknown' ? j.experienceLevel[0].toUpperCase() + j.experienceLevel.slice(1) : '', j.experienceText].filter(Boolean).join(' · ') || 'Not stated'],
    ['Posted', formatDate(j.postedAt)],
    ['Apply by', j.deadline ? `${formatDate(j.deadline)}${due !== null && due >= 0 && due <= 14 ? ` (${due === 0 ? 'today' : `${due} days left`})` : due !== null && due < 0 ? ' (closed)' : ''}` : 'Not stated'],
  ];
  if (j.remoteRegions?.length) facts.push(['Remote regions', j.remoteRegions.join(', ')]);

  return (
    <div className="pb-20 lg:pb-0">
      <button type="button" onClick={back} className="mb-4 inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-zinc-500 hover:text-zinc-900">
        <ArrowLeft className="size-4" aria-hidden /> Back
      </button>

      <Card as="section" className="p-5 sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <CompanyLogo name={j.company} src={j.companyLogo} size={56} />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">{j.title}</h1>
            <p className="mt-0.5 text-[15px] text-zinc-600">
              {safeHref(j.companyUrl) ? (
                <a href={safeHref(j.companyUrl)} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  {j.company}
                  <span className="sr-only"> (company website, opens in a new tab)</span>
                </a>
              ) : (
                j.company
              )}
              {' · '}
              {locationText(j)}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {j.isInternship && <Badge tone="brand">Internship</Badge>}
              <Badge>{WORK_MODE_LABEL[j.workMode]}</Badge>
              {j.remoteScope === 'worldwide' && <Badge tone="green">Open worldwide</Badge>}
              {j.employmentType && !['unknown', 'internship'].includes(j.employmentType) && <Badge>{j.employmentType}</Badge>}
              {j.manualImport && <Badge>Imported by you</Badge>}
              {q.data.application && <Badge tone="blue">{STATUS_LABEL[q.data.application.status]}</Badge>}
              {v?.status === 'expired' && <Badge tone="red">Link expired</Badge>}
              {v?.status === 'possibly_expired' && <Badge tone="amber">May be closed</Badge>}
            </div>
          </div>
          <div className="flex items-center gap-4 sm:flex-col sm:items-end">
            {m && <ScoreRing score={m.score} size={72} label={`${m.score}% match`} />}
            <div className="hidden gap-2 lg:flex">
              <Button variant="secondary" icon={saved ? <BookmarkCheck className="size-4 text-brand-600" aria-hidden /> : <Bookmark className="size-4" aria-hidden />} aria-pressed={saved} loading={toggleSave.isPending} onClick={() => toggleSave.mutate(saved)}>
                {saved ? 'Saved' : 'Save'}
              </Button>
              <ExternalButton href={j.applyUrl} icon={<ExternalLink className="size-4" aria-hidden />}>
                Apply on company site
              </ExternalButton>
            </div>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-zinc-100 pt-5 sm:grid-cols-3 lg:grid-cols-4">
          {facts.map(([k, val]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs text-zinc-500">{k}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words text-zinc-800">{val}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {m ? (
            <Card as="section" className="p-5">
              <SectionTitle title={`Why this is a ${m.score}% match`} description="How the score is calculated from your CV and preferences. It is an estimate, never a guarantee of selection." />
              {m.reasons.length > 0 && (
                <ul className="mb-4 space-y-1.5">
                  {m.reasons.map((r) => (
                    <li key={r} className="flex items-start gap-2 text-sm text-zinc-700"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />{r}</li>
                  ))}
                </ul>
              )}
              {m.issues.length > 0 && (
                <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <p className="mb-1.5 text-[13px] font-semibold text-amber-900">Check before applying</p>
                  <ul className="space-y-1">
                    {m.issues.map((r) => <li key={r} className="flex items-start gap-2 text-[13px] text-amber-900"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{r}</li>)}
                  </ul>
                </div>
              )}
              {breakdown.length > 0 && (
                <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {breakdown.map(([k, c]) => (
                    <div key={k}>
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="font-medium text-zinc-800">{COMPONENT_LABEL[k]}</span>
                        <span className="text-zinc-500 tabular-nums">{Math.round(c.score * 100)}%<span className="text-zinc-400"> · weight {Math.round(c.weight * 100)}%</span></span>
                      </div>
                      <ProgressBar value={c.score * 100} className="mt-1" tone={c.score >= 0.75 ? 'green' : c.score >= 0.4 ? 'brand' : 'amber'} label={COMPONENT_LABEL[k]} />
                      <p className="mt-1 text-xs text-zinc-500">{c.note}</p>
                    </div>
                  ))}
                </div>
              )}
              {m.breakdown?.eligibilityFactor !== undefined && m.breakdown.eligibilityFactor < 1 && (
                <p className="mt-4 text-xs text-amber-800">An eligibility adjustment (×{m.breakdown.eligibilityFactor}) was applied because this role is above your experience level.</p>
              )}
            </Card>
          ) : (
            <Card className="flex items-start gap-3 p-5">
              <Info className="mt-0.5 size-4 shrink-0 text-zinc-400" aria-hidden />
              <p className="text-sm text-zinc-600">This listing has no match score yet. Scores are calculated during a search, or when you save your CV analysis or preferences.</p>
            </Card>
          )}

          <Card as="section" className="p-5">
            <SectionTitle title="Skills" />
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="mb-1.5 text-xs font-medium text-zinc-500">You have</p>
                <div className="flex flex-wrap gap-1.5">{m?.matchingSkills.length ? m.matchingSkills.map((s) => <Badge key={s} tone="green">{s}</Badge>) : <span className="text-sm text-zinc-500">None matched</span>}</div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium text-zinc-500">To learn or add to your CV</p>
                <div className="flex flex-wrap gap-1.5">{m?.missingSkills.length ? m.missingSkills.map((s) => <Badge key={s} tone="amber">{s}</Badge>) : <span className="text-sm text-zinc-500">None</span>}</div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium text-zinc-500">Named in the listing</p>
                <div className="flex flex-wrap gap-1.5">{j.skills.length ? j.skills.map((s) => <Badge key={s}>{s}</Badge>) : <span className="text-sm text-zinc-500">No specific skills named</span>}</div>
              </div>
            </div>
            {m && m.missingSkills.length > 0 && (
              <p className="mt-4 text-xs text-zinc-500">
                Already know one of these? <Link to="/cv/analysis" className="link">Add it to your CV analysis</Link> and your scores update.
              </p>
            )}
          </Card>

          <Card as="section" className="p-5">
            <SectionTitle title="Job description" description="As published by the source. Always confirm details on the original page." />
            {j.description ? <Description text={j.description} /> : <p className="text-sm text-zinc-500">No description available. Open the original listing for details.</p>}
          </Card>
        </div>

        <div className="space-y-6">
          <Card as="section" className="p-5">
            <SectionTitle title="Application link" right={<ShieldCheck className="size-4 text-zinc-400" aria-hidden />} />
            {apply ? (
              <a href={apply} target="_blank" rel="noopener noreferrer" className="block text-[13px] break-all text-brand-700 hover:underline">
                {apply}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <p className="text-sm text-zinc-500">No usable link.</p>
            )}
            <div className="mt-3 flex items-center justify-between gap-2">
              <div>
                <Badge tone={v?.status === 'active' ? 'green' : v?.status === 'expired' ? 'red' : v?.status === 'possibly_expired' ? 'amber' : 'neutral'}>{VERIFY_LABEL[v?.status ?? 'unverified']}</Badge>
                <p className="mt-1 text-xs text-zinc-500">{v?.lastCheckedAt ? `Checked ${formatDateTime(v.lastCheckedAt)}` : 'Not checked yet'}</p>
              </div>
              <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" aria-hidden />} loading={verify.isPending} onClick={() => verify.mutate()}>Check link</Button>
            </div>
            {v?.note && <p className="mt-2 text-xs text-zinc-500">{v.note}</p>}
          </Card>

          <Card as="section" className="p-5">
            <SectionTitle title={q.data.application ? 'Your application' : 'Track this application'} description={q.data.application ? undefined : 'Keep status, dates and notes in one place.'} />
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveApp.mutate();
              }}
            >
              <Field label="Status">
                <Select value={app.status} onChange={(e) => setApp({ ...app, status: e.target.value as ApplicationStatus })}>
                  {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Applied on"><Input type="date" value={app.appliedAt} onChange={(e) => setApp({ ...app, appliedAt: e.target.value })} /></Field>
                <Field label="Interview"><Input type="date" value={app.interviewAt} onChange={(e) => setApp({ ...app, interviewAt: e.target.value })} /></Field>
              </div>
              <Field label="Follow-up reminder" hint="You get a notification on this date."><Input type="date" value={app.followUpAt} onChange={(e) => setApp({ ...app, followUpAt: e.target.value })} /></Field>
              <Field label="Notes"><Textarea rows={4} maxLength={5000} value={app.notes} onChange={(e) => setApp({ ...app, notes: e.target.value })} placeholder="Contacts, referral, what to prepare…" /></Field>
              <Button type="submit" className="w-full" loading={saveApp.isPending}>
                {q.data.application ? 'Save changes' : 'Start tracking'}
              </Button>
            </form>
            {q.data.application && q.data.application.history.length > 0 && (
              <div className="mt-4 border-t border-zinc-100 pt-3">
                <p className="mb-2 text-xs font-medium text-zinc-500">History</p>
                <ol className="relative space-y-2 border-l border-zinc-200 pl-4">
                  {q.data.application.history.map((h, i) => (
                    <li key={i} className="text-xs text-zinc-600">
                      <span aria-hidden className="absolute -left-[4.5px] mt-1 size-2 rounded-full bg-zinc-300" />
                      <span className="font-medium text-zinc-800">{STATUS_LABEL[h.status as ApplicationStatus] ?? h.status}</span> · {formatDateTime(h.at)}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Card>

          <Card as="section" className="p-5">
            <SectionTitle title="Found on" description={j.sources.length > 1 ? 'This listing appeared on several sources and was merged.' : undefined} />
            <ul className="space-y-2">
              {j.sources.map((s, i) => (
                <li key={`${s.source}-${i}`} className="text-sm">
                  {safeHref(s.url) ? (
                    <a href={safeHref(s.url)} target="_blank" rel="noopener noreferrer" className="font-medium text-zinc-800 hover:text-brand-700 hover:underline">
                      {s.sourceName ?? s.source}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    <span className="font-medium text-zinc-800">{s.sourceName ?? s.source}</span>
                  )}
                  <span className="block text-xs text-zinc-500">First seen {formatDate(s.firstSeenAt)} · last seen {formatDate(s.lastSeenAt)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      {/* Mobile action bar: Apply stays one tap away while reading. */}
      <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <Button variant="secondary" className="flex-1" icon={saved ? <BookmarkCheck className="size-4 text-brand-600" aria-hidden /> : <Bookmark className="size-4" aria-hidden />} aria-pressed={saved} loading={toggleSave.isPending} onClick={() => toggleSave.mutate(saved)}>
          {saved ? 'Saved' : 'Save'}
        </Button>
        <ExternalButton href={j.applyUrl} className="flex-[2]" icon={<ExternalLink className="size-4" aria-hidden />}>
          Apply
        </ExternalButton>
      </div>
    </div>
  );
}
