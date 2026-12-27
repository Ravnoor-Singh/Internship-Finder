import { Link, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowRight, CheckCircle2, CircleDashed, ExternalLink, KeyRound, Loader2, XCircle, Link2 } from 'lucide-react';
import { api } from '../lib/api';
import type { Match, SourceRun } from '../lib/types';
import { isFinished, searchPhase, useLiveSearch } from '../hooks/useLiveSearch';
import { useJobActions } from '../hooks/useJobActions';
import { JobCard } from '../components/JobCard';
import { formatDateTime, plural } from '../lib/format';
import { Badge, Card, EmptyState, ErrorState, LinkButton, Notice, PageHeader, PageSkeleton, SectionTitle } from '../components/ui';
import { AxiosError } from 'axios';

/** Best matches shown on this page; the rest are one click away. */
const PREVIEW = 5;

function StatusIcon({ s }: { s: SourceRun['status'] }) {
  if (s === 'ok') return <CheckCircle2 className="size-4 text-emerald-600" />;
  if (s === 'error') return <XCircle className="size-4 text-red-500" />;
  if (s === 'running') return <Loader2 className="size-4 animate-spin text-brand-600" />;
  if (s === 'skipped') return <KeyRound className="size-4 text-amber-500" />;
  if (s === 'external') return <Link2 className="size-4 text-zinc-400" />;
  return <CircleDashed className="size-4 text-zinc-300" />;
}

export default function SearchProgress() {
  const { id } = useParams();
  const q = useLiveSearch(id);
  const s = q.data;
  const { save, exclude } = useJobActions();
  const best = useQuery({
    queryKey: ['matches', { search: id, limit: String(PREVIEW) }],
    queryFn: async () => (await api.get<{ items: Match[]; total: number }>('/matches', { params: { search: id, limit: PREVIEW } })).data,
    enabled: Boolean(s?.totals.relevant),
    placeholderData: keepPreviousData,
  });

  if (q.isLoading) return <PageSkeleton rows={2} />;
  if (q.isError && !(q.error instanceof AxiosError && q.error.response?.status === 404)) {
    return <ErrorState title="Could not load this search" error={q.error} onRetry={() => void q.refetch()} />;
  }
  if (!s) {
    return (
      <EmptyState
        icon={<XCircle className="size-6" />}
        title="Search not found"
        description="It may have been deleted. Your search history lists every search you ran."
        action={<LinkButton to="/history">Open search history</LinkButton>}
      />
    );
  }

  const auto = s.sources.filter((x) => x.mode !== 'external');
  const done = auto.filter((x) => ['ok', 'error', 'skipped'].includes(x.status)).length;
  const pct = auto.length ? Math.round((done / auto.length) * 100) : 100;
  // Also live sources that could not run this time but have search links to fall back on.
  const external = s.sources.filter((x) => x.mode === 'external' || (x.status === 'skipped' && x.externalLinks.length > 0));
  const finished = isFinished(s);
  const okCount = auto.filter((x) => x.status === 'ok').length;
  const failedCount = auto.filter((x) => x.status === 'error').length;
  const title = !finished
    ? 'Searching…'
    : s.status === 'failed'
      ? okCount > 0
        ? 'Search stopped early'
        : 'Search did not finish'
      : failedCount > 0
        ? `Search finished · ${okCount} of ${okCount + failedCount} sources answered`
        : 'Search finished';

  return (
    <div>
      <PageHeader
        title={title}
        description={`Started ${formatDateTime(s.startedAt ?? s.createdAt)}${s.trigger === 'scheduled' ? ' · scheduled search' : ''}`}
        actions={
          (finished || s.totals.relevant > 0) && (
            <>
              {finished && <LinkButton to="/search" variant="secondary">New search</LinkButton>}
              {(s.status === 'completed' || s.totals.relevant > 0) && (
                <LinkButton to={`/results?search=${s._id}${s.totals.relevant ? '' : '&view=all'}`} className="flex-row-reverse" icon={<ArrowRight className="size-4" aria-hidden />}>
                  {s.totals.relevant ? `View ${plural(s.totals.relevant, 'relevant result')}` : `View all ${s.totals.unique} listings`}
                </LinkButton>
              )}
            </>
          )
        }
      />

      {s.status === 'completed' && failedCount > 0 && okCount > 0 && (
        <Notice className="mb-6" tone="info" title="Some sources could not be searched this time">
          Results from the {okCount} sources that answered are kept and scored. The reason for each failed source is listed below; try again later or check the Job sources page.
        </Notice>
      )}
      <Card className="mb-6 p-5">
        <div className="flex items-center justify-between text-sm" aria-live="polite">
          <span className="font-medium text-zinc-800">{done} of {auto.length} sources done</span>
          <span className="text-zinc-500 tabular-nums">{pct}%</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-100">
          <div className={clsx('h-full rounded-full transition-all duration-500', s.status === 'failed' ? 'bg-red-500' : 'bg-brand-600')} style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Listings fetched', s.totals.fetched],
            ['Unique listings compared', s.totals.unique],
            ['Relevant to you', s.totals.relevant],
            ['New since last time', s.totals.newMatches],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-zinc-50 px-3 py-2.5">
              <p className="text-[11px] text-zinc-500">{k}</p>
              <p className="text-lg font-semibold text-zinc-900 tabular-nums">{v}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-zinc-600" role="status">{searchPhase(s)}.</p>
        {s.error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{s.error}</p>}
      </Card>

      {!!best.data?.items.length && (
        <section className="mb-6" aria-label="Best matches so far">
          <SectionTitle
            title={finished ? 'Best matches' : 'Best matches so far'}
            description={finished ? undefined : 'New internships join this list as sources answer. You can already save or open them.'}
            right={best.data.total > PREVIEW ? <Link to={`/results?search=${s._id}`} className="link shrink-0 text-[13px]">See all {best.data.total}</Link> : undefined}
          />
          <div className="space-y-3">
            {best.data.items.map((m) => (
              <JobCard key={m._id} m={m} onSave={(x) => save.mutate(x)} onExclude={(x) => exclude.mutate(x)} />
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionTitle title="Sources searched" description="Live status of each source." />
          <ul className="divide-y divide-zinc-100">
            {auto.map((x) => (
              <li key={x.key} className="flex items-start gap-3 py-2.5">
                <span className="mt-0.5"><StatusIcon s={x.status} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-zinc-800">{x.name}</p>
                  {x.status === 'error' && <p className="text-xs text-red-600">{x.error}</p>}
                  {x.status === 'skipped' && <p className="text-xs text-amber-700">{x.error}</p>}
                  {x.coverage && x.coverage.searched.length > 0 && (
                    <p className="text-xs text-zinc-500">
                      Searched {x.coverage.searched.length} role/country search{x.coverage.searched.length === 1 ? '' : 'es'}
                      {x.coverage.skipped.length > 0 && <span className="text-amber-700"> · {x.coverage.skipped.length} left out (search budget): {x.coverage.skipped.slice(0, 4).join(', ')}{x.coverage.skipped.length > 4 ? '…' : ''}</span>}
                    </p>
                  )}
                  {x.coverage && (x.coverage.failed?.length ?? 0) > 0 && (
                    <p className="text-xs text-amber-700">
                      {x.coverage.failed!.length} search{x.coverage.failed!.length === 1 ? '' : 'es'} failed and {x.coverage.failed!.length === 1 ? 'was' : 'were'} left out ({x.coverage.failed![0].reason}); the other results are kept.
                    </p>
                  )}
                  {x.coverage && x.coverage.unsupported.length > 0 && (
                    <p className="text-xs text-amber-700">Not available here: {x.coverage.unsupported.join(', ')}</p>
                  )}
                </div>
                <div className="text-right text-xs text-zinc-500">
                  {x.status === 'ok' && <Badge tone="green">{x.found} found</Badge>}
                  {x.durationMs !== undefined && x.status !== 'skipped' && <p className="mt-0.5">{(x.durationMs / 1000).toFixed(1)}s</p>}
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Search these sites yourself" description="These platforms do not allow automated access, or we could not confirm it. Open the prepared searches; if you find a good role, add it with Import a job." />
          {!external.length && <p className="text-sm text-zinc-500">No external-only sources selected.</p>}
          <div className="space-y-4">
            {external.map((x) => (
              <div key={x.key}>
                <p className="text-sm font-medium text-zinc-800">{x.name}</p>
                <div className="mt-1.5 flex flex-col gap-1">
                  {x.externalLinks.map((l) => (
                    <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[13px] text-brand-700 hover:underline">
                      <ExternalLink className="size-3.5 shrink-0" /> {l.label}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {external.length > 0 && (
            <Link to="/import" className="mt-5 inline-flex text-[13px] font-medium text-zinc-700 hover:text-zinc-900">
              Import a job by link →
            </Link>
          )}
        </Card>
      </div>

      {s.queries.length > 0 && (
        <Card className="mt-6 p-5">
          <SectionTitle title="What we searched for" />
          <div className="flex flex-wrap gap-1.5">
            {s.queries.map((t) => <Badge key={t}>{t}</Badge>)}
          </div>
        </Card>
      )}
    </div>
  );
}
