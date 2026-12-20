import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, Bookmark, BriefcaseBusiness, CheckCircle2, Circle, FileDown, Layers, Radar, Search, Target } from 'lucide-react';
import { api } from '../lib/api';
import type { Job } from '../lib/types';
import { STATUS_LABEL, WORK_MODE_LABEL, formatDateTime, formatStipend } from '../lib/format';
import { useAuth } from '../hooks/useAuth';
import { Card, CompanyLogo, EmptyState, ErrorState, PageHeader, ScoreRing, SectionTitle, Skeleton } from '../components/ui';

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
  topMatches: { _id: string; score: number; job: Job }[];
  applications: Record<string, number>;
}

function Stat({ label, value, sub, icon }: { label: string; value: string | number; sub?: string; icon: React.ReactNode }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-zinc-500">{label}</p>
        <span className="text-zinc-400">{icon}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>}
    </Card>
  );
}

/** Single-series horizontal bars (magnitude). One hue; labels in text ink. */
function HBars({ rows, empty }: { rows: { label: string; count: number }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-zinc-500">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="group" title={`${r.label}: ${r.count}`}>
          <div className="mb-1 flex items-center justify-between text-[13px]">
            <span className="truncate text-zinc-700">{r.label}</span>
            <span className="text-zinc-500 tabular-nums">{r.count}</span>
          </div>
          <div className="h-2 rounded-full bg-zinc-100">
            <div className="h-2 rounded-full bg-brand-500 transition-[width] group-hover:bg-brand-600" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function Dashboard() {
  const { user, onboarding } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: async () => (await api.get<DashboardData>('/dashboard')).data });

  const steps = [
    { done: onboarding?.hasResume, label: 'Upload your CV', to: '/cv' },
    { done: onboarding?.hasRoles, label: 'Set roles and preferences', to: '/preferences' },
    { done: onboarding?.hasSearched, label: 'Run your first search', to: '/search' },
  ];
  const showOnboarding = steps.some((s) => !s.done);

  return (
    <div>
      <PageHeader
        title={`Hi ${user?.name?.split(' ')[0] ?? 'there'}`}
        description={q.data?.totals.lastSearchAt ? `Last search ${formatDateTime(q.data.totals.lastSearchAt)}` : 'Here is your internship search at a glance.'}
        actions={
          <>
            <Link to="/reports" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 shadow-card hover:bg-zinc-50">
              <FileDown className="size-4" /> Generate internship report PDF
            </Link>
            <Link to="/search" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white shadow-card hover:bg-brand-700">
              <Search className="size-4" /> New search
            </Link>
          </>
        }
      />

      {showOnboarding && (
        <Card className="mb-6 p-5">
          <SectionTitle title="Get set up" description="Three quick steps to your first matched list." />
          <ol className="grid gap-2 sm:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.label}>
                <Link to={s.to} className="flex items-center gap-3 rounded-lg border border-zinc-200 px-3 py-2.5 hover:bg-zinc-50">
                  {s.done ? <CheckCircle2 className="size-5 text-emerald-600" /> : <Circle className="size-5 text-zinc-300" />}
                  <span className={s.done ? 'text-sm text-zinc-500 line-through' : 'text-sm font-medium text-zinc-800'}>
                    {i + 1}. {s.label}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {q.isError && !q.data ? (
        <ErrorState title="Could not load your dashboard" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : q.data ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <Stat label="Discovered" value={q.data.totals.discovered} sub="unique listings" icon={<Layers className="size-4" />} />
            <Stat label="Relevant" value={q.data.totals.relevant} sub={`score ≥ ${q.data.totals.relevantThreshold}% and eligible`} icon={<Target className="size-4" />} />
            <Stat label="Sources searched" value={q.data.totals.sourcesSearched} sub="in the last search" icon={<Radar className="size-4" />} />
            <Stat label="Shortlisted" value={q.data.totals.shortlisted} sub="saved internships" icon={<Bookmark className="size-4" />} />
            <Stat label="Average match" value={q.data.totals.averageRelevantScore !== null ? `${q.data.totals.averageRelevantScore}%` : '—'} sub="of relevant roles" icon={<BriefcaseBusiness className="size-4" />} />
          </div>

          {q.data.totals.discovered === 0 ? (
            <div className="mt-6">
              <EmptyState icon={<Search className="size-6" />} title="No internships yet" description="Run a search to discover internships from every connected source." action={<Link to="/search" className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white">Start a search</Link>} />
            </div>
          ) : (
            <div className="mt-6 grid gap-6 lg:grid-cols-3">
              <Card className="p-5 lg:col-span-2">
                <SectionTitle title="Top matches" right={<Link to="/results" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline">See all <ArrowRight className="size-3.5" /></Link>} />
                {!q.data.topMatches.length && <p className="text-sm text-zinc-500">No relevant matches yet. Try widening your preferences.</p>}
                <ul className="divide-y divide-zinc-100">
                  {q.data.topMatches.map((m) => (
                    <li key={m._id}>
                      <Link to={`/jobs/${m.job._id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-zinc-50">
                        <CompanyLogo name={m.job.company} src={m.job.companyLogo} size={36} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-zinc-900">{m.job.title}</p>
                          <p className="truncate text-xs text-zinc-500">{m.job.company} · {WORK_MODE_LABEL[m.job.workMode]} · {formatStipend(m.job.stipend)}</p>
                        </div>
                        <ScoreRing score={m.score} size={44} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card className="p-5">
                <SectionTitle title="Match score distribution" description="All discovered listings" />
                <div className="h-52" role="img" aria-label={q.data.scoreBuckets.map((b) => `${b.label}: ${b.count}`).join(', ')}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={[...q.data.scoreBuckets].reverse()} margin={{ top: 4, right: 4, bottom: 0, left: -24 }} barCategoryGap={8}>
                      <CartesianGrid vertical={false} stroke="#f4f4f5" />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#71717a' }} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#a1a1aa' }} />
                      <Tooltip cursor={{ fill: '#f4f4f5' }} contentStyle={{ borderRadius: 8, border: '1px solid #e4e4e7', fontSize: 12 }} formatter={(v) => [v, 'Listings']} labelFormatter={(l) => `Score ${l}%`} />
                      <Bar dataKey="count" fill="#6366f1" radius={[4, 4, 0, 0]} maxBarSize={36} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5">
                <SectionTitle title="Relevant roles by source" />
                <HBars rows={q.data.bySource.map((s) => ({ label: s.name, count: s.count }))} empty="No relevant roles yet." />
              </Card>
              <Card className="p-5">
                <SectionTitle title="Relevant roles by work mode" />
                <HBars rows={q.data.byWorkMode.sort((a, b) => b.count - a.count).map((s) => ({ label: WORK_MODE_LABEL[s.mode] ?? s.mode, count: s.count }))} empty="No relevant roles yet." />
              </Card>
              <Card className="p-5">
                <SectionTitle title="Skills to learn next" description="Most often missing from your CV in relevant roles" />
                <HBars rows={q.data.topMissingSkills.map((s) => ({ label: s.skill, count: s.count }))} empty="No gaps found. Nice." />
              </Card>

              <Card className="p-5 lg:col-span-3">
                <SectionTitle title="Applications" right={<Link to="/applications" className="text-[13px] font-medium text-brand-700 hover:underline">Open tracker</Link>} />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
                  {(Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[]).map((s) => (
                    <div key={s} className="rounded-lg bg-zinc-50 px-3 py-2.5">
                      <p className="truncate text-[11px] text-zinc-500">{STATUS_LABEL[s]}</p>
                      <p className="text-lg font-semibold text-zinc-900 tabular-nums">{q.data!.applications[s] ?? 0}</p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
