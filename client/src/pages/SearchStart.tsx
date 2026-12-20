import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ExternalLink, KeyRound, Play, Radar, SlidersHorizontal } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Preferences, Resume, SearchRecord, SourceInfo } from '../lib/types';
import { WORK_MODE_LABEL } from '../lib/format';
import { Badge, Button, Card, ErrorState, LinkButton, Notice, PageHeader, PageSkeleton, SectionTitle } from '../components/ui';
import { SourceStatusBadge } from '../components/SourceStatus';

export default function SearchStart() {
  const nav = useNavigate();
  const prefs = useQuery({ queryKey: ['preferences'], queryFn: async () => (await api.get<{ preferences: Preferences }>('/preferences')).data.preferences });
  const resume = useQuery({ queryKey: ['resume'], queryFn: async () => (await api.get<{ resume: Resume | null }>('/resume')).data });
  const sources = useQuery({ queryKey: ['sources'], queryFn: async () => (await api.get<{ sources: SourceInfo[]; query: { variants: string[]; queries: string[] } }>('/sources')).data });
  const history = useQuery({ queryKey: ['searches', 1], queryFn: async () => (await api.get<{ items: SearchRecord[]; running: boolean }>('/searches')).data });
  const [roles, setRoles] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (prefs.data) setRoles(prefs.data.roles);
  }, [prefs.data]);
  useEffect(() => {
    if (sources.data && prefs.data) {
      const searchable = sources.data.sources.filter((s) => s.runnable || s.externalLinks.length > 0).map((s) => s.key);
      setSelected(prefs.data.sources.length ? prefs.data.sources.filter((k) => searchable.includes(k)) : searchable);
    }
  }, [sources.data, prefs.data]);

  const start = useMutation({
    mutationFn: async () => (await api.post<{ search: SearchRecord }>('/searches', { roles, sources: selected })).data.search,
    onSuccess: (s) => nav(`/search/${s._id}`),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (prefs.isLoading || sources.isLoading) return <PageSkeleton rows={3} />;
  // Without preferences or the source list there is nothing to configure: say so instead of crashing.
  if (prefs.isError || sources.isError || !prefs.data || !sources.data) {
    return (
      <>
        <PageHeader title="Search internships" />
        <ErrorState
          title="Could not prepare the search"
          error={prefs.error ?? sources.error}
          onRetry={() => {
            void prefs.refetch();
            void sources.refetch();
          }}
        />
      </>
    );
  }
  const p = prefs.data;
  const catalog = sources.data;
  const running = history.data?.items.find((h) => h.status === 'running');
  const groups: { title: string; desc: string; mode: SourceInfo['mode'][] }[] = [
    { title: 'Searched directly', desc: 'Official APIs and public feeds, including company career boards. Results appear in your dashboard.', mode: ['api', 'feed'] },
    { title: 'External search', desc: 'These sites do not allow automated access. We prepare targeted search links you open yourself. Internshala, LinkedIn, Indeed and Glassdoor listings also appear in your results through Google Jobs once its key is set.', mode: ['external'] },
  ];

  return (
    <div>
      <PageHeader title="Search internships" description="We search every selected source at the same time. One slow or failing source never stops the others." />

      {running && (
        <Notice className="mb-6" tone="info" icon={<Radar className="size-4 animate-pulse" />} title="A search is running right now" action={<LinkButton to={`/search/${running._id}`} size="sm" variant="secondary">View progress</LinkButton>}>
          You can start a new one once it finishes.
        </Notice>
      )}
      {resume.isSuccess && !resume.data?.resume && (
        <Notice className="mb-6" tone="warning" icon={<AlertTriangle className="size-4" />} title="No CV uploaded" action={<LinkButton to="/cv" size="sm" variant="secondary">Upload your CV</LinkButton>}>
          Searching works, but match scores are much better with your skills.
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-5">
            <SectionTitle title="Roles to search" description="Untick a role to leave it out of this search." right={<Link to="/preferences" className="text-[13px] font-medium text-brand-700 hover:underline">Edit</Link>} />
            {!p.roles.length ? (
              <p className="text-sm text-zinc-600">No roles set. <Link to="/preferences" className="font-medium text-brand-700 underline">Add roles in preferences</Link>.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {p.roles.map((r) => {
                  const on = roles.includes(r);
                  return (
                    <button key={r} onClick={() => setRoles(on ? roles.filter((x) => x !== r) : [...roles, r])} aria-pressed={on} className={`cursor-pointer rounded-full border px-3 py-1.5 text-[13px] font-medium ${on ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-zinc-300 text-zinc-500 line-through'}`}>
                      {r}
                    </button>
                  );
                })}
              </div>
            )}
            {catalog.query.variants.length ? (
              <p className="mt-4 text-xs text-zinc-500">
                Also searching variations like: {catalog.query.variants.slice(0, 6).join(' · ')}
              </p>
            ) : null}
          </Card>

          {groups.map((g) => {
            const list = catalog.sources.filter((s) => g.mode.includes(s.mode));
            return (
              <Card key={g.title} className="p-5">
                <SectionTitle
                  title={g.title}
                  description={g.desc}
                  right={
                    <button
                      type="button"
                      className="link shrink-0 cursor-pointer text-[13px]"
                      onClick={() => {
                        const keys = list.filter((s) => !(s.status === 'needs_key' && !s.externalLinks.length)).map((s) => s.key);
                        const allOn = keys.every((k) => selected.includes(k));
                        setSelected(allOn ? selected.filter((k) => !keys.includes(k)) : [...new Set([...selected, ...keys])]);
                      }}
                    >
                      Toggle all
                    </button>
                  }
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  {list.map((s) => {
                    // Sources with search links stay selectable without a key: they still add those links.
                    const disabled = s.status === 'needs_key' && !s.externalLinks.length;
                    const on = selected.includes(s.key);
                    return (
                      <label key={s.key} className={`flex items-start gap-2.5 rounded-lg border p-3 ${disabled ? 'cursor-not-allowed border-zinc-200 bg-zinc-50/80' : 'cursor-pointer border-zinc-200 hover:bg-zinc-50'}`}>
                        <input type="checkbox" className="mt-0.5 accent-brand-600" disabled={disabled} checked={on && !disabled} onChange={() => setSelected(on ? selected.filter((k) => k !== s.key) : [...selected, s.key])} />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-zinc-800">
                            {s.name}
                            <SourceStatusBadge status={s.status} />
                            {s.status === 'needs_key' && <Badge tone="amber" icon={<KeyRound className="size-3" />}>{s.missingCredentials.join(' + ')}</Badge>}
                            {s.internshipFocused && <Badge tone="brand">Internships</Badge>}
                          </span>
                          <span className="mt-0.5 block text-xs text-zinc-500">{s.description}</span>
                          {(s.status === 'error' || s.status === 'unavailable') && <span className="mt-0.5 block text-xs text-red-600">Last request failed: {s.lastError}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </div>

        <div>
          <Card className="sticky top-20 p-5">
            <h3 className="text-sm font-semibold text-zinc-900">This search uses</h3>
            <dl className="mt-3 space-y-2.5 text-sm">
              <div><dt className="text-xs text-zinc-500">Roles</dt><dd className="text-zinc-800">{roles.length ? roles.join(', ') : '—'}</dd></div>
              <div><dt className="text-xs text-zinc-500">CV skills</dt><dd className="text-zinc-800">{resume.data?.resume?.analysis.skills.slice(0, 8).join(', ') || '—'}</dd></div>
              <div><dt className="text-xs text-zinc-500">Work mode</dt><dd className="text-zinc-800">{p.workModes.map((m) => WORK_MODE_LABEL[m]).join(', ') || 'Any'}{p.remoteWorldwide ? ' · Remote worldwide' : ''}</dd></div>
              <div><dt className="text-xs text-zinc-500">Locations</dt><dd className="text-zinc-800">{p.locations.map((l) => (l.city ? `${l.city}, ${l.country}` : l.country)).join('; ') || 'Any'}</dd></div>
              <div><dt className="text-xs text-zinc-500">Posted within</dt><dd className="text-zinc-800">{p.datePostedWithinDays ? `${p.datePostedWithinDays} days` : 'Any time'}</dd></div>
              <div><dt className="text-xs text-zinc-500">Sources selected</dt><dd className="text-zinc-800">{selected.length}</dd></div>
            </dl>
            <Button size="lg" className="mt-5 w-full" icon={<Play className="size-4" aria-hidden />} loading={start.isPending} disabled={!!running || (!roles.length && !resume.data?.resume) || !selected.length} onClick={() => start.mutate()}>
              {start.isPending ? 'Starting…' : 'Start search'}
            </Button>
            {!selected.length && <p className="mt-2 text-center text-xs text-amber-700">Select at least one source.</p>}
            {!roles.length && !resume.data?.resume && <p className="mt-2 text-center text-xs text-amber-700">Add a role or upload your CV first.</p>}
            <p className="mt-3 text-center text-xs text-zinc-500">Usually takes under a minute. You can leave the page; you will get a notification.</p>
            <Link to="/preferences" className="mt-3 flex items-center justify-center gap-1.5 text-[13px] font-medium text-zinc-600 hover:text-zinc-900">
              <SlidersHorizontal className="size-3.5" /> Change preferences
            </Link>
            <Link to="/sources" className="mt-2 flex items-center justify-center gap-1.5 text-[13px] text-zinc-500 hover:text-zinc-800">
              How each source is accessed <ExternalLink className="size-3" />
            </Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
