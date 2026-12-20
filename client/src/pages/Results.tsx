import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileDown, Filter, Search, SearchX, X } from 'lucide-react';
import { api } from '../lib/api';
import type { Match, Preferences } from '../lib/types';
import { Button, ChoiceChips, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Select, Tabs, Toggle } from '../components/ui';
import { JobCard, JobCardSkeleton } from '../components/JobCard';
import { useJobActions } from '../hooks/useJobActions';

interface Facets {
  countries: { value: string; count: number }[];
  sources: { value: string; label: string; count: number }[];
  skills: { value: string; count: number }[];
  roles: { value: string; count: number }[];
}

const KEYS = ['view', 'sort', 'q', 'role', 'minStipend', 'maxStipend', 'paid', 'modes', 'countries', 'worldwide', 'sources', 'minScore', 'postedWithinDays', 'skills', 'internshipOnly', 'search', 'page'] as const;

export default function Results() {
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { save, exclude } = useJobActions();
  const get = (k: string, d = '') => params.get(k) ?? d;
  const list = (k: string) => (params.get(k) ? params.get(k)!.split(',') : []);
  const setParam = (patch: Record<string, string | string[] | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      const val = Array.isArray(v) ? v.join(',') : v;
      if (!val) next.delete(k);
      else next.set(k, val);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  const query = useMemo(() => {
    const o: Record<string, string> = {};
    for (const k of KEYS) if (params.get(k)) o[k] = params.get(k)!;
    return o;
  }, [params]);
  const view = get('view', 'relevant');

  const matches = useQuery({
    queryKey: ['matches', query],
    queryFn: async () => (await api.get<{ items: Match[]; total: number; page: number; pages: number }>('/matches', { params: query })).data,
    placeholderData: keepPreviousData,
  });
  const facets = useQuery({ queryKey: ['matches', 'facets'], queryFn: async () => (await api.get<Facets>('/matches/facets')).data, staleTime: 60_000 });
  const prefs = useQuery({ queryKey: ['preferences'], queryFn: async () => (await api.get<{ preferences: Preferences }>('/preferences')).data.preferences });
  const currency = prefs.data?.stipend.currency ?? 'INR';
  const activeCount = KEYS.filter((k) => !['view', 'sort', 'page', 'search'].includes(k) && params.get(k)).length;

  const filters = (
    <div className="space-y-5">
      <Field label="Keyword">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" />
          <Input className="pl-9" placeholder="Title, company or skill" defaultValue={get('q')} onKeyDown={(e) => e.key === 'Enter' && setParam({ q: (e.target as HTMLInputElement).value })} onBlur={(e) => e.target.value !== get('q') && setParam({ q: e.target.value })} />
        </div>
      </Field>
      {!!facets.data?.roles.length && (
        <Field label="Job role">
          <Select value={get('role')} onChange={(e) => setParam({ role: e.target.value })}>
            <option value="">Any role</option>
            {facets.data.roles.map((r) => <option key={r.value} value={r.value}>{r.value} ({r.count})</option>)}
          </Select>
        </Field>
      )}
      <Field label={`Minimum match: ${get('minScore', '0')}%`}>
        <input type="range" min={0} max={95} step={5} value={Number(get('minScore', '0'))} onChange={(e) => setParam({ minScore: e.target.value === '0' ? undefined : e.target.value })} className="w-full accent-brand-600" />
      </Field>
      <Field label="Work mode">
        <ChoiceChips value={list('modes')} onChange={(v) => setParam({ modes: v })} options={[{ value: 'remote', label: 'Remote' }, { value: 'hybrid', label: 'Hybrid' }, { value: 'onsite', label: 'On-site' }]} />
      </Field>
      <Toggle label="Worldwide remote only" checked={get('worldwide') === 'true'} onChange={(v) => setParam({ worldwide: v ? 'true' : undefined })} />
      <Toggle label="Internships only" checked={get('internshipOnly') === 'true'} onChange={(v) => setParam({ internshipOnly: v ? 'true' : undefined })} />
      <Field label="Stipend">
        <Select value={get('paid', 'any')} onChange={(e) => setParam({ paid: e.target.value === 'any' ? undefined : e.target.value })}>
          <option value="any">Paid and unpaid</option>
          <option value="paid">Paid (stipend stated)</option>
          <option value="unpaid">Unpaid</option>
        </Select>
      </Field>
      <Field label={`Monthly stipend (${currency})`} hint="Uses converted amounts. Hides listings without a stated stipend.">
        <div className="flex items-center gap-2">
          <Input type="number" min={0} placeholder="Min" defaultValue={get('minStipend')} onBlur={(e) => setParam({ minStipend: e.target.value })} aria-label="Minimum stipend" />
          <span className="text-zinc-400">–</span>
          <Input type="number" min={0} placeholder="Max" defaultValue={get('maxStipend')} onBlur={(e) => setParam({ maxStipend: e.target.value })} aria-label="Maximum stipend" />
        </div>
      </Field>
      <Field label="Date posted">
        <Select value={get('postedWithinDays')} onChange={(e) => setParam({ postedWithinDays: e.target.value })}>
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="3">Last 3 days</option>
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
        </Select>
      </Field>
      {!!facets.data?.countries.length && (
        <Field label="Country">
          <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
            {facets.data.countries.map((c) => {
              const on = list('countries').includes(c.value);
              return (
                <label key={c.value} className="flex cursor-pointer items-center justify-between gap-2 text-sm text-zinc-700">
                  <span className="flex items-center gap-2"><input type="checkbox" className="accent-brand-600" checked={on} onChange={() => setParam({ countries: on ? list('countries').filter((x) => x !== c.value) : [...list('countries'), c.value] })} />{c.value}</span>
                  <span className="text-xs text-zinc-400 tabular-nums">{c.count}</span>
                </label>
              );
            })}
          </div>
        </Field>
      )}
      {!!facets.data?.sources.length && (
        <Field label="Source platform">
          <div className="space-y-1">
            {facets.data.sources.map((c) => {
              const on = list('sources').includes(c.value);
              return (
                <label key={c.value} className="flex cursor-pointer items-center justify-between gap-2 text-sm text-zinc-700">
                  <span className="flex items-center gap-2"><input type="checkbox" className="accent-brand-600" checked={on} onChange={() => setParam({ sources: on ? list('sources').filter((x) => x !== c.value) : [...list('sources'), c.value] })} />{c.label}</span>
                  <span className="text-xs text-zinc-400 tabular-nums">{c.count}</span>
                </label>
              );
            })}
          </div>
        </Field>
      )}
      {!!facets.data?.skills.length && (
        <Field label="Required skills" hint="Show listings that need all selected skills.">
          <div className="flex flex-wrap gap-1.5">
            {facets.data.skills.slice(0, 24).map((s) => {
              const on = list('skills').includes(s.value);
              return (
                <button key={s.value} onClick={() => setParam({ skills: on ? list('skills').filter((x) => x !== s.value) : [...list('skills'), s.value] })} className={`cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-zinc-700 ring-zinc-200 hover:ring-zinc-300'}`}>
                  {s.value}
                </button>
              );
            })}
          </div>
        </Field>
      )}
      {activeCount > 0 && (
        <Button variant="ghost" size="sm" icon={<X className="size-3.5" />} onClick={() => setParams(new URLSearchParams(view !== 'relevant' ? { view } : {}), { replace: true })}>
          Clear all filters
        </Button>
      )}
    </div>
  );

  const d = matches.data;
  return (
    <div>
      <PageHeader
        title="Internships"
        description={d ? `${d.total} ${view === 'relevant' ? 'relevant' : view === 'excluded' ? 'excluded' : ''} opportunities${get('search') ? ' from the selected search' : ''}` : matches.isError ? 'Results could not be loaded' : 'Loading…'}
        actions={
          <>
            <Link to="/reports" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 shadow-card hover:bg-zinc-50">
              <FileDown className="size-4" /> PDF report
            </Link>
            <Link to="/search" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white shadow-card hover:bg-brand-700">
              <Search className="size-4" /> New search
            </Link>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={view as 'relevant'} onChange={(v) => setParam({ view: v === 'relevant' ? undefined : v })} tabs={[{ value: 'relevant', label: 'Relevant' }, { value: 'all' as 'relevant', label: 'All discovered' }, { value: 'excluded' as 'relevant', label: 'Excluded' }]} />
        <div className="flex items-center gap-2">
          <Button variant="secondary" className="lg:hidden" icon={<Filter className="size-4" />} onClick={() => setFiltersOpen(true)}>
            Filters{activeCount ? ` (${activeCount})` : ''}
          </Button>
          <Select aria-label="Sort by" value={get('sort', 'match')} onChange={(e) => setParam({ sort: e.target.value === 'match' ? undefined : e.target.value })} className="w-auto">
            <option value="match">Highest match</option>
            <option value="stipend">Highest stipend</option>
            <option value="recent">Most recent</option>
            <option value="company">Company name</option>
          </Select>
        </div>
      </div>
      {get('search') && (
        <div className="mb-4 flex items-center gap-2 text-[13px] text-zinc-600">
          Showing results from one search.
          <button className="cursor-pointer font-medium text-brand-700 hover:underline" onClick={() => setParam({ search: undefined })}>Show all</button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="hidden lg:block">
          <div className="card sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto p-4">{filters}</div>
        </aside>
        <div className="min-w-0 space-y-3">
          {matches.isLoading && Array.from({ length: 4 }, (_, i) => <JobCardSkeleton key={i} />)}
          {matches.isError && <ErrorState title="Could not load internships" error={matches.error} onRetry={() => void matches.refetch()} compact={Boolean(d)} />}
          {d && !matches.isError && !d.items.length && (
            <EmptyState
              icon={<SearchX className="size-6" />}
              title={activeCount ? 'No internships match these filters' : view === 'excluded' ? 'Nothing excluded' : 'No internships yet'}
              description={activeCount ? 'Try removing a filter or lowering the minimum match.' : view === 'relevant' ? 'Run a search, or switch to "All discovered" to see every listing we found.' : undefined}
              action={!activeCount && view !== 'excluded' ? <Link to="/search" className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white">Start a search</Link> : undefined}
            />
          )}
          {d?.items.map((m) => <JobCard key={m._id} m={m} onSave={(x) => save.mutate(x)} onExclude={(x) => exclude.mutate(x)} />)}
          {d && d.pages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <Button variant="secondary" size="sm" icon={<ChevronLeft className="size-4" />} disabled={d.page <= 1} onClick={() => setParam({ page: String(d.page - 1) })}>Previous</Button>
              <span className="text-[13px] text-zinc-500">Page {d.page} of {d.pages}</span>
              <Button variant="secondary" size="sm" disabled={d.page >= d.pages} onClick={() => setParam({ page: String(d.page + 1) })}>Next <ChevronRight className="size-4" /></Button>
            </div>
          )}
          <p className="pt-2 text-center text-xs text-zinc-400">Match scores are estimates to help you prioritise. They do not guarantee selection.</p>
        </div>
      </div>

      <Modal open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filters" footer={<Button onClick={() => setFiltersOpen(false)}>Show results</Button>}>
        {filters}
      </Modal>
    </div>
  );
}
