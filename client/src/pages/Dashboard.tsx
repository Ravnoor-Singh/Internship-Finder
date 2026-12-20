import { lazy, Suspense, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  ArrowRight,
  BellRing,
  Bookmark,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  Circle,
  FileDown,
  GraduationCap,
  History,
  Radar,
  Search,
  Target,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';
import type { ApplicationStatus, Job } from '../lib/types';
import { STATUS_LABEL, WORK_MODE_LABEL, formatDate, formatStipend, plural, timeAgo } from '../lib/format';
import { useAuth } from '../hooks/useAuth';
import { Badge, Card, CompanyLogo, EmptyState, ErrorState, LinkButton, ProgressBar, ScoreRing, SectionTitle, Skeleton, StatCard } from '../components/ui';

const ScoreChart = lazy(() => import('../components/charts/ScoreChart'));

interface DashboardData {
  totals: {
    discovered: number;
    relevant: number;
    excluded: number;
    averageRelevantScore: number | null;
    shortlisted: number;
    searches: number;
    sourcesSearched: number;
    lastSearchAt: string | null;
    lastSearchStatus: string | null;
    lastSearchId: string | null;
    relevantThreshold: number;
  };
  scoreBuckets: { label: string; count: number }[];
  bySource: { key: string; name: string; count: number }[];
  byWorkMode: { mode: string; count: number }[];
  topMissingSkills: { skill: string; count: number }[];
  topMatches: { _id: string; score: number; reasons?: string[]; matchingSkills?: string[]; job: Job }[];
  applications: Record<string, number>;
  recentSearches?: { _id: string; status: string; trigger: string; roles: string[]; totals: { unique: number; relevant: number; newMatches: number }; startedAt: string }[];
  upcoming?: { _id: string; status: ApplicationStatus; interviewAt?: string; followUpAt?: string; job: { _id: string; title: string; company: string; companyLogo?: string } }[];
}

/** The application journey, left to right; closed outcomes are counted separately. */
const PIPELINE: { key: ApplicationStatus[]; label: string; color: string }[] = [
  { key: ['saved', 'interested'], label: 'Interested', color: 'bg-zinc-400' },
  { key: ['applied'], label: 'Applied', color: 'bg-sky-500' },
  { key: ['interview_scheduled', 'interviewing'], label: 'Interviewing', color: 'bg-amber-500' },
  { key: ['offer_received'], label: 'Offers', color: 'bg-emerald-500' },
];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** Single-series horizontal bars: one hue, labels in text colour, values as numbers. */
function HBars({ rows, empty }: { rows: { label: string; count: number }[]; empty: ReactNode }) {
  if (!rows.length) return <p className="text-sm text-zinc-500">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex items-center justify-between gap-3 text-[13px]">
            <span className="truncate text-zinc-700">{r.label}</span>
            <span className="text-zinc-500 tabular-nums">{r.count}</span>
          </div>
          <div className="h-2 rounded-full bg-zinc-100" aria-hidden>
            <div className="h-2 rounded-full bg-brand-500" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading your dashboard…</span>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[104px]" />)}</div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Skeleton className="h-80 lg:col-span-2" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user, onboarding } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: async () => (await api.get<DashboardData>('/dashboard')).data });

  const steps = [
    { done: onboarding?.hasResume, label: 'Upload your CV', hint: 'So we know your skills', to: '/cv' },
    { done: onboarding?.hasRoles, label: 'Choose roles and preferences', hint: 'Roles, stipend, locations', to: '/preferences' },
    { done: onboarding?.hasSearched, label: 'Run your first search', hint: 'Every source at once', to: '/search' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const d = q.data;
  const t = d?.totals;
  const activeApps = d ? PIPELINE.flatMap((p) => p.key).filter((k) => k !== 'offer_received').reduce((n, k) => n + (d.applications[k] ?? 0), 0) : 0;
  const pipelineTotal = d ? PIPELINE.reduce((n, p) => n + p.key.reduce((m, k) => m + (d.applications[k] ?? 0), 0), 0) : 0;
  const closed = d ? (d.applications.rejected ?? 0) + (d.applications.not_interested ?? 0) : 0;

  const lastSearchText = t?.lastSearchAt
    ? `Last search ${timeAgo(t.lastSearchAt)}${t.lastSearchStatus === 'failed' ? ' (did not finish)' : ''} · ${plural(t.relevant, 'relevant internship')}`
    : 'Here is your internship search at a glance.';

  return (
    <div>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-zinc-900 sm:text-2xl">
            {greeting()}, {user?.name?.split(' ')[0] ?? 'there'}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">{lastSearchText}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton to="/reports" variant="secondary" icon={<FileDown className="size-4" aria-hidden />}>
            PDF report
          </LinkButton>
          <LinkButton to="/search" icon={<Search className="size-4" aria-hidden />}>
            New search
          </LinkButton>
        </div>
      </div>

      {next && (
        <Card as="section" className="mb-6 overflow-hidden">
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-zinc-900">Get set up · {doneCount} of 3 done</h2>
              <p className="mt-0.5 text-[13px] text-zinc-500">Three quick steps to your first ranked list of internships.</p>
            </div>
            <LinkButton to={next.to} className="flex-row-reverse" icon={<ArrowRight className="size-4" aria-hidden />}>
              {next.label}
            </LinkButton>
          </div>
          <ProgressBar value={(doneCount / 3) * 100} className="mx-5 mb-4" label="Setup progress" />
          <ol className="grid border-t border-zinc-100 sm:grid-cols-3 sm:divide-x sm:divide-zinc-100">
            {steps.map((s, i) => (
              <li key={s.label}>
                <Link to={s.to} className="flex items-center gap-3 px-5 py-3 hover:bg-zinc-50">
                  {s.done ? <CheckCircle2 className="size-5 shrink-0 text-emerald-600" aria-hidden /> : <Circle className="size-5 shrink-0 text-zinc-300" aria-hidden />}
                  <span className="min-w-0">
                    <span className={clsx('block text-sm', s.done ? 'text-zinc-500 line-through' : 'font-medium text-zinc-800')}>
                      {i + 1}. {s.label}
                      <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
                    </span>
                    <span className="block text-xs text-zinc-500">{s.hint}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {q.isError && !d ? (
        <ErrorState title="Could not load your dashboard" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isLoading || !d || !t ? (
        <DashboardSkeleton />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Relevant internships" value={t.relevant} sub={`of ${plural(t.discovered, 'listing')} found`} icon={<Target className="size-4" />} to="/results" tone="brand" />
            <StatCard label="Average match" value={t.averageRelevantScore !== null ? `${t.averageRelevantScore}%` : '—'} sub={`relevant at ${t.relevantThreshold}%+ and eligible`} icon={<TrendingUp className="size-4" />} />
            <StatCard label="Saved" value={t.shortlisted} sub="on your shortlist" icon={<Bookmark className="size-4" />} to="/saved" />
            <StatCard label="Active applications" value={activeApps} sub={(d.applications.offer_received ?? 0) > 0 ? plural(d.applications.offer_received, 'offer') : 'in progress'} icon={<BriefcaseBusiness className="size-4" />} to="/applications" />
          </div>

          {t.discovered === 0 ? (
            <div className="mt-6">
              <EmptyState
                icon={<Radar className="size-6" />}
                title="No internships yet"
                description="Run a search to discover internships from every connected source. It usually takes under a minute."
                action={<LinkButton to="/search" icon={<Search className="size-4" aria-hidden />}>Start a search</LinkButton>}
              />
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
              <Card as="section" className="p-5 lg:col-span-2">
                <SectionTitle
                  title="Top matches"
                  description="Your strongest relevant internships right now."
                  right={<Link to="/results" className="link inline-flex items-center gap-1 text-[13px]">See all <ArrowRight className="size-3.5" aria-hidden /></Link>}
                />
                {!d.topMatches.length ? (
                  <p className="text-sm text-zinc-500">
                    No relevant matches yet. Try <Link to="/preferences" className="link">widening your preferences</Link> or browse <Link to="/results?view=all" className="link">all discovered listings</Link>.
                  </p>
                ) : (
                  <ul className="-mx-2 divide-y divide-zinc-100">
                    {d.topMatches.map((m) => (
                      <li key={m._id}>
                        <Link to={`/jobs/${m.job._id}`} className="flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-zinc-50">
                          <CompanyLogo name={m.job.company} src={m.job.companyLogo} size={40} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-zinc-900">{m.job.title}</p>
                            <p className="truncate text-xs text-zinc-500">
                              {m.job.company} · {WORK_MODE_LABEL[m.job.workMode]} · {formatStipend(m.job.stipend)}
                            </p>
                            {m.reasons?.[0] && <p className="mt-0.5 truncate text-xs text-emerald-700">✓ {m.reasons[0]}</p>}
                          </div>
                          <ScoreRing score={m.score} size={44} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card as="section" className="p-5">
                <SectionTitle title="Coming up" description="Interviews and follow-ups in the next two weeks." right={<CalendarDays className="size-4 text-zinc-400" aria-hidden />} />
                {!d.upcoming?.length ? (
                  <div className="rounded-lg bg-zinc-50 px-4 py-6 text-center">
                    <BellRing className="mx-auto size-5 text-zinc-300" aria-hidden />
                    <p className="mt-2 text-sm text-zinc-600">Nothing scheduled.</p>
                    <p className="text-xs text-zinc-500">Add interview dates and follow-up reminders from an internship's page.</p>
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {d.upcoming.map((a) => {
                      const overdue = a.followUpAt && new Date(a.followUpAt) < new Date();
                      const interview = a.interviewAt && new Date(a.interviewAt) >= new Date(Date.now() - 86400e3);
                      return (
                        <li key={a._id}>
                          <Link to={`/jobs/${a.job._id}`} className="flex items-start gap-3 rounded-lg p-1 hover:bg-zinc-50">
                            <CompanyLogo name={a.job.company} src={a.job.companyLogo} size={32} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] font-medium text-zinc-900">{a.job.title}</span>
                              <span className="block truncate text-xs text-zinc-500">{a.job.company}</span>
                              <span className="mt-1 flex flex-wrap gap-1.5">
                                {interview && <Badge tone="amber">Interview {formatDate(a.interviewAt, false)}</Badge>}
                                {a.followUpAt && <Badge tone={overdue ? 'red' : 'neutral'}>{overdue ? 'Follow-up overdue' : `Follow up ${formatDate(a.followUpAt, false)}`}</Badge>}
                              </span>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              <Card as="section" className="p-5 lg:col-span-2">
                <SectionTitle title="Application journey" right={<Link to="/applications" className="link text-[13px]">Open tracker</Link>} />
                {pipelineTotal === 0 && closed === 0 ? (
                  <p className="text-sm text-zinc-500">
                    You are not tracking any applications yet. Open an internship and choose <span className="font-medium text-zinc-700">Track this application</span>.
                  </p>
                ) : (
                  <>
                    <div className="flex h-2.5 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
                      {PIPELINE.map((p) => {
                        const n = p.key.reduce((m, k) => m + (d.applications[k] ?? 0), 0);
                        return n ? <div key={p.label} className={p.color} style={{ width: `${(n / Math.max(pipelineTotal, 1)) * 100}%` }} /> : null;
                      })}
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      {PIPELINE.map((p) => (
                        <div key={p.label} className="rounded-lg bg-zinc-50 px-3 py-2.5">
                          <dt className="flex items-center gap-1.5 text-[11px] text-zinc-500"><span className={clsx('size-2 rounded-full', p.color)} aria-hidden />{p.label}</dt>
                          <dd className="text-lg font-semibold text-zinc-900 tabular-nums">{p.key.reduce((m, k) => m + (d.applications[k] ?? 0), 0)}</dd>
                        </div>
                      ))}
                      <div className="rounded-lg bg-zinc-50 px-3 py-2.5">
                        <dt className="text-[11px] text-zinc-500">Closed</dt>
                        <dd className="text-lg font-semibold text-zinc-900 tabular-nums">{closed}</dd>
                      </div>
                    </dl>
                    <p className="sr-only">{PIPELINE.map((p) => `${p.label}: ${p.key.reduce((m, k) => m + (d.applications[k] ?? 0), 0)}`).join(', ')}. {STATUS_LABEL.rejected} or not interested: {closed}.</p>
                  </>
                )}
              </Card>

              <Card as="section" className="p-5">
                <SectionTitle title="Skills to learn next" description="Most often missing from your CV in relevant roles." right={<GraduationCap className="size-4 text-zinc-400" aria-hidden />} />
                <HBars rows={d.topMissingSkills.slice(0, 6).map((s) => ({ label: s.skill, count: s.count }))} empty="No gaps found in your relevant roles." />
                {d.topMissingSkills.length > 0 && (
                  <p className="mt-4 text-xs text-zinc-500">
                    Already know one? <Link to="/cv/analysis" className="link">Add it to your CV analysis</Link> to update your scores.
                  </p>
                )}
              </Card>

              <Card as="section" className="p-5">
                <SectionTitle title="Match score distribution" description="All discovered listings" />
                <div className="h-52" role="img" aria-label={`Match scores: ${d.scoreBuckets.map((b) => `${b.label}%: ${b.count}`).join(', ')}`}>
                  <Suspense fallback={<Skeleton className="h-full" />}>
                    <ScoreChart buckets={d.scoreBuckets} />
                  </Suspense>
                </div>
              </Card>

              <Card as="section" className="p-5">
                <SectionTitle title="Relevant roles by source" />
                <HBars rows={d.bySource.slice(0, 7).map((s) => ({ label: s.name, count: s.count }))} empty="No relevant roles yet." />
              </Card>

              <Card as="section" className="p-5">
                <SectionTitle title="Recent searches" right={<Link to="/history" className="link text-[13px]">History</Link>} />
                {!d.recentSearches?.length ? (
                  <p className="text-sm text-zinc-500">No searches yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {d.recentSearches.map((s) => (
                      <li key={s._id}>
                        <Link to={`/search/${s._id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-zinc-50">
                          <History className="size-4 shrink-0 text-zinc-400" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-zinc-800">{s.roles.join(', ') || 'Based on CV skills'}</span>
                            <span className="block text-xs text-zinc-500">
                              {timeAgo(s.startedAt)} · {s.status === 'completed' ? `${s.totals.relevant} relevant, ${s.totals.newMatches} new` : s.status === 'failed' ? 'did not finish' : 'running…'}
                            </span>
                          </span>
                          {s.trigger === 'scheduled' && <Badge>Scheduled</Badge>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 border-t border-zinc-100 pt-3">
                  <h3 className="eyebrow mb-2">Relevant roles by work mode</h3>
                  <HBars rows={[...d.byWorkMode].sort((a, b) => b.count - a.count).map((s) => ({ label: WORK_MODE_LABEL[s.mode] ?? s.mode, count: s.count }))} empty="" />
                </div>
              </Card>
            </div>
          )}
          {q.isError && <p role="status" className="mt-4 text-center text-xs text-amber-700">Showing the last loaded data: the latest refresh failed.</p>}
        </>
      )}
    </div>
  );
}
