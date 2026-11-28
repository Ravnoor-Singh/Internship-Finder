import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { Ban, Bookmark, BookmarkCheck, CalendarClock, Clock, ExternalLink, Globe2, MapPin, RotateCcw, Wallet, AlertTriangle } from 'lucide-react';
import type { Match } from '../lib/types';
import { STATUS_LABEL, WORK_MODE_LABEL, formatDate, formatStipend, locationText, timeAgo } from '../lib/format';
import { Badge, CompanyLogo, ScoreRing } from './ui';

export function JobCard({ m, onSave, onExclude, busy }: { m: Match; onSave: (m: Match) => void; onExclude: (m: Match) => void; busy?: boolean }) {
  const j = m.job;
  const sources = [...new Set(j.sources.map((s) => (s.sourceName ?? s.source).split(' · ')[0]))];
  const via = j.sources.map((s) => s.sourceName?.split(' · via ')[1]).find(Boolean);
  return (
    <article className={clsx('card group p-4 transition hover:border-zinc-300 sm:p-5', m.excluded && 'opacity-70')}>
      <div className="flex gap-4">
        <CompanyLogo name={j.company} src={j.companyLogo} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Link to={`/jobs/${j._id}`} className="text-[15px] font-semibold text-zinc-900 hover:text-brand-700">
                {j.title}
              </Link>
              <p className="text-sm text-zinc-600">{j.company}</p>
            </div>
            <ScoreRing score={m.score} />
          </div>

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-zinc-600">
            <span className="inline-flex items-center gap-1.5"><Wallet className="size-3.5 text-zinc-400" />{formatStipend(j.stipend)}</span>
            <span className="inline-flex items-center gap-1.5"><Globe2 className="size-3.5 text-zinc-400" />{WORK_MODE_LABEL[j.workMode]}{j.workMode === 'remote' && j.remoteScope === 'worldwide' ? ' · worldwide' : ''}</span>
            <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="size-3.5 shrink-0 text-zinc-400" /><span className="truncate">{locationText(j)}</span></span>
            {j.countries.length > 0 && <span className="text-zinc-500">{j.countries.slice(0, 3).join(', ')}</span>}
            <span className="inline-flex items-center gap-1.5"><Clock className="size-3.5 text-zinc-400" />{j.postedAt ? `Posted ${timeAgo(j.postedAt)}` : 'Post date not stated'}</span>
            {j.deadline && <span className="inline-flex items-center gap-1.5"><CalendarClock className="size-3.5 text-zinc-400" />Apply by {formatDate(j.deadline)}</span>}
          </div>

          {(m.matchingSkills.length > 0 || j.skills.length > 0) && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {m.matchingSkills.slice(0, 6).map((s) => <Badge key={s} tone="green">{s}</Badge>)}
              {j.skills.filter((s) => !m.matchingSkills.includes(s)).slice(0, 5).map((s) => <Badge key={s}>{s}</Badge>)}
            </div>
          )}

          {m.reasons[0] && <p className="mt-3 text-[13px] text-zinc-600">✓ {m.reasons[0]}</p>}
          {m.issues[0] && (
            <p className="mt-1 flex items-start gap-1.5 text-[13px] text-amber-700">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              {m.issues[0]}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              {j.isInternship && <Badge tone="brand">Internship</Badge>}
              {sources.map((s) => <Badge key={s} tone="neutral">{s}</Badge>)}
              {via && <span>via {via}</span>}
              {m.applicationStatus && <Badge tone="blue">{STATUS_LABEL[m.applicationStatus]}</Badge>}
              {j.verification?.status && j.verification.status !== 'unverified' && j.verification.status !== 'active' && <Badge tone={j.verification.status === 'expired' ? 'red' : 'amber'}>{j.verification.status === 'expired' ? 'Expired' : 'Possibly expired'}</Badge>}
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => onExclude(m)} disabled={busy} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800">
                {m.excluded ? <><RotateCcw className="size-3.5" /> Restore</> : <><Ban className="size-3.5" /> Exclude</>}
              </button>
              <button onClick={() => onSave(m)} disabled={busy} className={clsx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium', m.saved ? 'bg-brand-50 text-brand-700' : 'text-zinc-600 hover:bg-zinc-100')}>
                {m.saved ? <BookmarkCheck className="size-3.5" /> : <Bookmark className="size-3.5" />} {m.saved ? 'Saved' : 'Save'}
              </button>
              <a href={j.applyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-[13px] font-medium text-white hover:bg-zinc-800">
                Apply <ExternalLink className="size-3.5" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

export function JobCardSkeleton() {
  return (
    <div className="card p-5">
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
