import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, FileDown, Loader2, Search, SearchX, SlidersHorizontal, X } from 'lucide-react';
import { api } from '../lib/api';
import type { Match, Preferences } from '../lib/types';
import { WORK_MODE_LABEL, plural } from '../lib/format';
import { Button, ChoiceChips, Drawer, EmptyState, ErrorState, Field, Input, LinkButton, PageHeader, Select, Tabs, Toggle } from '../components/ui';
import { JobCard, JobCardSkeleton } from '../components/JobCard';
import { useJobActions } from '../hooks/useJobActions';
import { isFinished, searchPhase, useLiveSearch } from '../hooks/useLiveSearch';

interface Facets {
  countries: { value: string; count: number }[];
  sources: { value: string; label: string; count: number }[];
  skills: { value: string; count: number }[];
  roles: { value: string; count: number }[];
}

type View = 'relevant' | 'all' | 'excluded';

/** Every filter lives in the URL, so a filtered list can be bookmarked, shared and restored with Back. */
const KEYS = ['view', 'sort', 'q', 'role', 'minStipend', 'maxStipend', 'paid', 'modes', 'countries', 'worldwide', 'sources', 'minScore', 'postedWithinDays', 'skills', 'internshipOnly', 'search', 'page'] as const;
const NOT_FILTERS = new Set(['view', 'sort', 'page', 'search']);
const POSTED: Record<string, string> = { '1': 'Last 24 hours', '3': 'Last 3 days', '7': 'Last 7 days', '14': 'Last 14 days', '30': 'Last 30 days' };

/** A text input that edits a URL parameter after the user pauses typing (or presses Enter). */
function DebouncedInput({ value, onCommit, delay = 400, ...rest }: { value: string; onCommit: (v: string) => void; delay?: number } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  // Follow outside changes (clear all, Back button).
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => commit.current(text.trim()), delay);
    return () => clearTimeout(t);
  }, [text, value, delay]);
  return <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && commit.current(text.trim())} {...rest} />;
}

function CheckList({ items, selected, onToggle, label }: { items: { value: string; label?: string; count: number }[]; selected: string[]; onToggle: (v: string) => void; label: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  return (
    <div>
      <ul className="space-y-0.5" aria-label={label}>
        {shown.map((c) => {
          const on = selected.includes(c.value);
          return (
            <li key={c.value}>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-1 text-sm text-zinc-700 hover:bg-zinc-50">
                <span className="flex min-w-0 items-center gap-2">
                  <input type="checkbox" checked={on} onChange={() => onToggle(c.value)} />
                  <span className="truncate">{c.label ?? c.value}</span>
                </span>
                <span className="text-xs text-zinc-400 tabular-nums">{c.count}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {items.length > 8 && (
        <button type="button" onClick={() => setAll(!all)} className="link mt-1 cursor-pointer text-xs">
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

function Chip({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white py-0.5 pr-1 pl-2.5 text-[13px] text-zinc-700 shadow-card">
      {children}
      <button type="button" onClick={onRemove} className="cursor-pointer rounded-full p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800" aria-label={`Remove filter: ${typeof children === 'string' ? children : 'filter'}`}>
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

function Pagination({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  const nums = [...new Set([1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <Button variant="secondary" size="sm" icon={<ChevronLeft className="size-4" aria-hidden />} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <ol className="flex items-center gap-1">
        {nums.map((n, i) => (
          <li key={n} className="flex items-center gap-1">
            {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-zinc-400" aria-hidden>…</span>}
            <button
              type="button"
              onClick={() => onPage(n)}
              aria-current={n === page ? 'page' : undefined}
              aria-label={`Page ${n}`}
              className={clsx('min-w-8 cursor-pointer rounded-lg px-2 py-1 text-[13px] font-medium tabular-nums', n === page ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100')}
            >
              {n}
            </button>
          </li>
        ))}
      </ol>
      <Button variant="secondary" size="sm" className="flex-row-reverse" icon={<ChevronRight className="size-4" aria-hidden />} disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}

export default function Results() {
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const listTop = useRef<HTMLDivElement>(null);
  const { save, exclude } = useJobActions();
  const live = useLiveSearch(params.get('search') ?? undefined).data;
  const get = (k: string, d = '') => params.get(k) ?? d;
  const list = (k: string) => (params.get(k) ? params.get(k)!.split(',').filter(Boolean) : []);
  const setParam = (patch: Record<string, string | string[] | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      const val = Array.isArray(v) ? v.join(',') : v;
      if (!val) next.delete(k);
      else next.set(k, val);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: !('page' in patch) });
  };
  const toggleIn = (k: string, v: string) => {
    const cur = list(k);
    setParam({ [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };

  const query = useMemo(() => {
    const o: Record<string, string> = {};
    for (const k of KEYS) if (params.get(k)) o[k] = params.get(k)!;
    return o;
  }, [params]);
  const view = get('view', 'relevant') as View;

  const matches = useQuery({
    queryKey: ['matches', query],
    queryFn: async () => (await api.get<{ items: Match[]; total: number; page: number; pages: number }>('/matches', { params: query })).data,
    placeholderData: keepPreviousData,
  });
  const facets = useQuery({ queryKey: ['matches', 'facets'], queryFn: async () => (await api.get<Facets>('/matches/facets')).data, staleTime: 60_000 });
  const prefs = useQuery({ queryKey: ['preferences'], queryFn: async () => (await api.get<{ preferences: Preferences }>('/preferences')).data.preferences, staleTime: 60_000 });
  const currency = prefs.data?.stipend.currency ?? 'INR';

  const sourceLabel = (v: string) => facets.data?.sources.find((s) => s.value === v)?.label ?? v;
  /** One removable chip per active filter value. */
  const chips: { key: string; label: string; remove: () => void }[] = [];
  if (get('q')) chips.push({ key: 'q', label: `“${get('q')}”`, remove: () => setParam({ q: undefined }) });
  if (get('role')) chips.push({ key: 'role', label: get('role'), remove: () => setParam({ role: undefined }) });
  if (get('minScore')) chips.push({ key: 'minScore', label: `Match ≥ ${get('minScore')}%`, remove: () => setParam({ minScore: undefined }) });
  for (const m of list('modes')) chips.push({ key: `m-${m}`, label: WORK_MODE_LABEL[m] ?? m, remove: () => toggleIn('modes', m) });
  if (get('worldwide') === 'true') chips.push({ key: 'ww', label: 'Worldwide remote', remove: () => setParam({ worldwide: undefined }) });
  if (get('internshipOnly') === 'true') chips.push({ key: 'io', label: 'Internships only', remove: () => setParam({ internshipOnly: undefined }) });
  if (get('paid')) chips.push({ key: 'paid', label: get('paid') === 'paid' ? 'Paid' : 'Unpaid', remove: () => setParam({ paid: undefined }) });
  if (get('minStipend')) chips.push({ key: 'min', label: `≥ ${currency} ${Number(get('minStipend')).toLocaleString('en-US')}/mo`, remove: () => setParam({ minStipend: undefined }) });
  if (get('maxStipend')) chips.push({ key: 'max', label: `≤ ${currency} ${Number(get('maxStipend')).toLocaleString('en-US')}/mo`, remove: () => setParam({ maxStipend: undefined }) });
  if (get('postedWithinDays')) chips.push({ key: 'posted', label: POSTED[get('postedWithinDays')] ?? `Last ${get('postedWithinDays')} days`, remove: () => setParam({ postedWithinDays: undefined }) });
  for (const c of list('countries')) chips.push({ key: `c-${c}`, label: c, remove: () => toggleIn('countries', c) });
  for (const s of list('sources')) chips.push({ key: `s-${s}`, label: sourceLabel(s), remove: () => toggleIn('sources', s) });
  for (const s of list('skills')) chips.push({ key: `k-${s}`, label: `Needs ${s}`, remove: () => toggleIn('skills', s) });
  const activeCount = KEYS.filter((k) => !NOT_FILTERS.has(k) && params.get(k)).length;
  const clearAll = () => {
    const keep = new URLSearchParams();
    for (const k of ['view', 'sort', 'search']) if (params.get(k)) keep.set(k, params.get(k)!);
    setParams(keep, { replace: true });
  };

  const d = matches.data;
  const updating = matches.isFetching && matches.isPlaceholderData;

  const filters = (
    <div className="space-y-6">
      <Field label="Keyword" hint="Title, company or skill">
        <DebouncedInput value={get('q')} onCommit={(v) => setParam({ q: v || undefined })} placeholder="e.g. React, Google, data" type="search" />
      </Field>
      {!!facets.data?.roles.length && (
        <Field label="Matched role">
          <Select value={get('role')} onChange={(e) => setParam({ role: e.target.value })}>
            <option value="">Any role</option>
            {facets.data.roles.map((r) => <option key={r.value} value={r.value}>{r.value} ({r.count})</option>)}
          </Select>
        </Field>
      )}
      <Field label={`Minimum match: ${get('minScore', '0')}%`}>
        <input type="range" min={0} max={95} step={5} value={Number(get('minScore', '0'))} onChange={(e) => setParam({ minScore: e.target.value === '0' ? undefined : e.target.value })} className="w-full" aria-label="Minimum match score" aria-valuetext={`${get('minScore', '0')}%`} />
      </Field>
      <Field label="Work mode">
        <ChoiceChips value={list('modes')} onChange={(v) => setParam({ modes: v })} options={[{ value: 'remote', label: 'Remote' }, { value: 'hybrid', label: 'Hybrid' }, { value: 'onsite', label: 'On-site' }]} />
      </Field>
      <div className="space-y-1">
        <Toggle label="Worldwide remote only" checked={get('worldwide') === 'true'} onChange={(v) => setParam({ worldwide: v ? 'true' : undefined })} />
        <Toggle label="Internships only" checked={get('internshipOnly') === 'true'} onChange={(v) => setParam({ internshipOnly: v ? 'true' : undefined })} />
      </div>
      <Field label="Stipend">
        <Select value={get('paid', 'any')} onChange={(e) => setParam({ paid: e.target.value === 'any' ? undefined : e.target.value })}>
          <option value="any">Paid and unpaid</option>
          <option value="paid">Paid (stipend stated)</option>
          <option value="unpaid">Unpaid</option>
        </Select>
      </Field>
      <Field label={`Monthly stipend (${currency})`} hint="Converted to your currency. Hides listings without a stated stipend.">
        <div className="flex items-center gap-2">
          <DebouncedInput type="number" inputMode="numeric" min={0} placeholder="Min" value={get('minStipend')} onCommit={(v) => setParam({ minStipend: v })} aria-label="Minimum monthly stipend" />
          <span className="text-zinc-400" aria-hidden>–</span>
          <DebouncedInput type="number" inputMode="numeric" min={0} placeholder="Max" value={get('maxStipend')} onCommit={(v) => setParam({ maxStipend: v })} aria-label="Maximum monthly stipend" />
        </div>
      </Field>
      <Field label="Date posted">
        <Select value={get('postedWithinDays')} onChange={(e) => setParam({ postedWithinDays: e.target.value })}>
          <option value="">Any time</option>
          {Object.entries(POSTED).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      {!!facets.data?.countries.length && (
        <Field label="Country">
          <CheckList label="Countries" items={facets.data.countries} selected={list('countries')} onToggle={(v) => toggleIn('countries', v)} />
        </Field>
      )}
      {!!facets.data?.sources.length && (
        <Field label="Source platform">
          <CheckList label="Sources" items={facets.data.sources} selected={list('sources')} onToggle={(v) => toggleIn('sources', v)} />
        </Field>
      )}
      {!!facets.data?.skills.length && (
        <Field label="Required skills" hint="Listings that need all of the selected skills.">
          <ChoiceChips value={list('skills')} onChange={(v) => setParam({ skills: v })} options={facets.data.skills.slice(0, 24).map((s) => ({ value: s.value, label: s.value, count: s.count }))} />
        </Field>
      )}
    </div>
  );

  const goToPage = (p: number) => {
    setParam({ page: String(p) });
    listTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div>
      <PageHeader
        title="Internships"
        description="Ranked by how well each listing fits your CV and preferences."
        actions={
          <>
            <LinkButton to="/reports" variant="secondary" icon={<FileDown className="size-4" aria-hidden />}>PDF report</LinkButton>
            <LinkButton to="/search" icon={<Search className="size-4" aria-hidden />}>New search</LinkButton>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs<View>
          label="Which listings"
          value={view}
          onChange={(v) => setParam({ view: v === 'relevant' ? undefined : v })}
          tabs={[{ value: 'relevant', label: 'Relevant' }, { value: 'all', label: 'All discovered' }, { value: 'excluded', label: 'Hidden' }]}
        />
        <div className="flex items-center gap-2">
          <Button variant="secondary" className="lg:hidden" icon={<SlidersHorizontal className="size-4" aria-hidden />} onClick={() => setFiltersOpen(true)}>
            Filters{activeCount ? ` (${activeCount})` : ''}
          </Button>
          <label className="sr-only" htmlFor="sort">Sort by</label>
          <Select id="sort" value={get('sort', 'match')} onChange={(e) => setParam({ sort: e.target.value === 'match' ? undefined : e.target.value })} className="w-auto">
            <option value="match">Best match</option>
            <option value="stipend">Highest stipend</option>
            <option value="recent">Most recent</option>
            <option value="company">Company A–Z</option>
          </Select>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[264px_1fr]">
        <aside className="hidden lg:block" aria-label="Filters">
          <div className="card sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto p-4">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900">Filters</h2>
              {activeCount > 0 && <button type="button" onClick={clearAll} className="link cursor-pointer text-xs">Clear all</button>}
            </div>
            {filters}
          </div>
        </aside>

        <div className="min-w-0 space-y-3" ref={listTop} style={{ scrollMarginTop: '5rem' }}>
          <div className="flex min-h-7 flex-wrap items-center gap-2">
            <p className="mr-1 text-sm text-zinc-600" aria-live="polite">
              {d ? (
                <>
                  <span className="font-semibold text-zinc-900 tabular-nums">{d.total.toLocaleString('en-US')}</span> {view === 'excluded' ? 'hidden' : view === 'relevant' ? 'relevant' : ''} {d.total === 1 ? 'internship' : 'internships'}
                  {get('search') ? ' from one search' : ''}
                </>
              ) : matches.isError ? (
                'Results could not be loaded'
              ) : (
                'Loading results…'
              )}
            </p>
            {updating && <Loader2 className="size-4 animate-spin text-zinc-400" aria-label="Updating" />}
            {get('search') && <Chip onRemove={() => setParam({ search: undefined })}>One search only</Chip>}
            {chips.map((c) => (
              <Chip key={c.key} onRemove={c.remove}>{c.label}</Chip>
            ))}
            {chips.length > 1 && <button type="button" onClick={clearAll} className="link cursor-pointer text-[13px]">Clear all</button>}
          </div>

          {live && !isFinished(live) && (
            <p role="status" className="flex items-center gap-2 text-[13px] text-zinc-600">
              <Loader2 className="size-3.5 animate-spin text-brand-600" aria-hidden />
              {searchPhase(live)}. New internships join this list by themselves. <Link to={`/search/${live._id}`} className="link">Progress</Link>
            </p>
          )}
          {matches.isLoading && Array.from({ length: 4 }, (_, i) => <JobCardSkeleton key={i} />)}
          {matches.isError && <ErrorState title="Could not load internships" error={matches.error} onRetry={() => void matches.refetch()} compact={Boolean(d)} />}
          {d && !matches.isError && !d.items.length && (
            <EmptyState
              icon={<SearchX className="size-6" />}
              title={activeCount ? 'No internships match these filters' : view === 'excluded' ? 'Nothing hidden' : view === 'relevant' ? 'No relevant internships yet' : 'No internships yet'}
              description={
                activeCount
                  ? 'Try removing a filter or lowering the minimum match.'
                  : view === 'relevant'
                    ? 'Run a search, or look at all discovered listings: some may need a small change to your preferences to count as relevant.'
                    : view === 'excluded'
                      ? 'Listings you hide from your results appear here, so you can restore them.'
                      : undefined
              }
              action={
                activeCount ? (
                  <Button variant="secondary" onClick={clearAll}>Clear all filters</Button>
                ) : view === 'relevant' ? (
                  <>
                    <LinkButton to="/search">Start a search</LinkButton>
                    <Button variant="secondary" onClick={() => setParam({ view: 'all' })}>Show all discovered</Button>
                  </>
                ) : view === 'all' ? (
                  <LinkButton to="/search">Start a search</LinkButton>
                ) : undefined
              }
            />
          )}
          <div className={clsx('space-y-3 transition-opacity', updating && 'opacity-60')}>
            {d?.items.map((m) => (
              <JobCard key={m._id} m={m} onSave={(x) => save.mutate(x)} onExclude={(x) => exclude.mutate(x)} />
            ))}
          </div>
          {d && <Pagination page={d.page} pages={d.pages} onPage={goToPage} />}
          <p className="pt-2 text-center text-xs text-zinc-500">
            Match scores are estimates to help you prioritise. They never guarantee selection. <Link to="/sources" className="link">How sources are searched</Link>
          </p>
        </div>
      </div>

      <Drawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={`Filters${activeCount ? ` (${activeCount})` : ''}`}
        side="right"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={!activeCount} onClick={clearAll}>Clear all</Button>
            <Button className="flex-1" onClick={() => setFiltersOpen(false)}>
              {d ? `Show ${plural(d.total, 'result')}` : 'Show results'}
            </Button>
          </div>
        }
      >
        <div className="p-4">{filters}</div>
      </Drawer>
    </div>
  );
}
