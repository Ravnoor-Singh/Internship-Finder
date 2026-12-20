import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import clsx from 'clsx';
import { AlertTriangle, Ban, Bookmark, BookmarkCheck, CalendarClock, Check, Clock, ExternalLink, Globe2, MapPin, RotateCcw, Wallet } from 'lucide-react';
import type { Match } from '../lib/types';
import { STATUS_LABEL, WORK_MODE_LABEL, daysUntil, formatDate, formatStipend, locationText, timeAgo } from '../lib/format';
import { Badge, CompanyLogo, ExternalButton, ScoreRing } from './ui';

function Meta({ icon, children, className }: { icon: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <span className={clsx('inline-flex min-w-0 items-center gap-1.5', className)}>
      <span className="shrink-0 text-zinc-400" aria-hidden>{icon}</span>
      <span className="truncate">{children}</span>
    </span>
  );
}

export function JobCard({ m, onSave, onExclude, busy }: { m: Match; onSave: (m: Match) => void; onExclude: (m: Match) => void; busy?: boolean }) {
  const j = m.job;
  const sources = [...new Set(j.sources.map((s) => (s.sourceName ?? s.source).split(' · ')[0]))];
  const via = j.sources.map((s) => s.sourceName?.split(' · via ')[1]).find(Boolean);
  const missing = m.missingSkills.slice(0, 3);
  const due = daysUntil(j.deadline);
  const titleId = `job-${m._id}`;
  const qc = useQueryClient();
  // Start loading the details when the pointer or keyboard reaches the title, so opening it feels instant.
  const prefetch = () => qc.prefetchQuery({ queryKey: ['job', j._id], queryFn: async () => (await api.get(`/jobs/${j._id}`)).data, staleTime: 30_000 });

  return (
    <article aria-labelledby={titleId} className={clsx('card group p-4 transition hover:border-zinc-300 hover:shadow-raised sm:p-5', m.excluded && 'opacity-75')}>
      <div className="flex gap-4">
        <CompanyLogo name={j.company} src={j.companyLogo} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id={titleId} className="text-[15px] leading-snug font-semibold text-zinc-900">
                <Link to={`/jobs/${j._id}`} onMouseEnter={prefetch} onFocus={prefetch} className="hover:text-brand-700 focus-visible:text-brand-700">
                  {j.title}
                </Link>
              </h3>
              <p className="mt-0.5 truncate text-sm text-zinc-600">{j.company}</p>
            </div>
            <ScoreRing score={m.score} label={`${m.score}% match`} />
          </div>

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-zinc-600">
            <Meta icon={<Wallet className="size-3.5" />} className={j.stipend?.disclosed && !j.stipend.unpaid ? 'font-medium text-zinc-800' : undefined}>
              {formatStipend(j.stipend)}
            </Meta>
            <Meta icon={<Globe2 className="size-3.5" />}>
              {WORK_MODE_LABEL[j.workMode]}
              {j.workMode === 'remote' && j.remoteScope === 'worldwide' ? ' · worldwide' : ''}
            </Meta>
            <Meta icon={<MapPin className="size-3.5" />} className="max-w-full">{locationText(j)}</Meta>
            <Meta icon={<Clock className="size-3.5" />}>{j.postedAt ? `Posted ${timeAgo(j.postedAt)}` : 'Post date not stated'}</Meta>
            {j.deadline && (
              <Meta icon={<CalendarClock className="size-3.5" />} className={due !== null && due >= 0 && due <= 7 ? 'font-medium text-amber-700' : undefined}>
                {due !== null && due < 0 ? `Closed ${formatDate(j.deadline)}` : `Apply by ${formatDate(j.deadline)}`}
              </Meta>
            )}
          </div>

          {(m.reasons.length > 0 || m.issues.length > 0) && (
            <div className="mt-3 space-y-1">
              {m.reasons.slice(0, 2).map((r) => (
                <p key={r} className="flex items-start gap-1.5 text-[13px] text-zinc-700">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden />
                  {r}
                </p>
              ))}
              {m.issues[0] && (
                <p className="flex items-start gap-1.5 text-[13px] text-amber-800">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {m.issues[0]}
                </p>
              )}
            </div>
          )}

          {(m.matchingSkills.length > 0 || missing.length > 0) && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {m.matchingSkills.length > 0 && <span className="sr-only">Matching skills:</span>}
              {m.matchingSkills.slice(0, 6).map((s) => (
                <Badge key={s} tone="green" icon={<Check className="size-3" aria-hidden />}>{s}</Badge>
              ))}
              {missing.length > 0 && <span className="sr-only">Missing skills:</span>}
              {missing.map((s) => (
                <Badge key={s} tone="outline">{s}</Badge>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-3">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              {j.isInternship && <Badge tone="brand">Internship</Badge>}
              {m.applicationStatus && <Badge tone="blue">{STATUS_LABEL[m.applicationStatus]}</Badge>}
              {j.verification?.status === 'expired' && <Badge tone="red">Expired</Badge>}
              {j.verification?.status === 'possibly_expired' && <Badge tone="amber">Possibly expired</Badge>}
              <span className="truncate">
                {sources.join(', ')}
                {via ? ` · via ${via}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onExclude(m)}
                disabled={busy}
                aria-label={m.excluded ? `Restore ${j.title}` : `Hide ${j.title} from results`}
                className="btn btn-sm btn-ghost text-zinc-500"
              >
                {m.excluded ? <RotateCcw className="size-3.5" aria-hidden /> : <Ban className="size-3.5" aria-hidden />}
                <span className="hidden sm:inline">{m.excluded ? 'Restore' : 'Hide'}</span>
              </button>
              <button
                type="button"
                onClick={() => onSave(m)}
                disabled={busy}
                aria-pressed={Boolean(m.saved)}
                aria-label={m.saved ? `Remove ${j.title} from saved` : `Save ${j.title}`}
                className={clsx('btn btn-sm', m.saved ? 'bg-brand-50 text-brand-800 hover:bg-brand-100' : 'btn-ghost')}
              >
                {m.saved ? <BookmarkCheck className="size-3.5" aria-hidden /> : <Bookmark className="size-3.5" aria-hidden />}
                {m.saved ? 'Saved' : 'Save'}
              </button>
              <ExternalButton href={j.applyUrl} variant="dark" size="sm" icon={<ExternalLink className="size-3.5" aria-hidden />}>
                Apply
              </ExternalButton>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

export function JobCardSkeleton() {
  return (
    <div className="card p-5" aria-hidden>
      <div className="flex gap-4">
        <div className="size-11 animate-pulse rounded-lg bg-zinc-200/70" />
        <div className="flex-1 space-y-2.5">
          <div className="h-4 w-1/2 animate-pulse rounded bg-zinc-200/70" />
          <div className="h-3 w-1/4 animate-pulse rounded bg-zinc-200/70" />
          <div className="h-3 w-3/4 animate-pulse rounded bg-zinc-200/70" />
          <div className="flex gap-1.5 pt-1">
            {[1, 2, 3].map((i) => <div key={i} className="h-5 w-14 animate-pulse rounded bg-zinc-200/70" />)}
          </div>
        </div>
      </div>
    </div>
  );
}
