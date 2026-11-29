import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ExternalLink, KeyRound, Play, Radar, SlidersHorizontal } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Preferences, Resume, SearchRecord, SourceInfo } from '../lib/types';
import { WORK_MODE_LABEL } from '../lib/format';
import { Badge, Button, Card, PageHeader, SectionTitle, Skeleton } from '../components/ui';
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

  if (prefs.isLoading || sources.isLoading) return <Skeleton className="h-96 w-full" />;
  const p = prefs.data!;
  const running = history.data?.items.find((h) => h.status === 'running');
  const groups: { title: string; desc: string; mode: SourceInfo['mode'][] }[] = [
    { title: 'Searched directly', desc: 'Official APIs and public feeds, including company career boards. Results appear in your dashboard.', mode: ['api', 'feed'] },
    { title: 'External search', desc: 'These sites do not allow automated access. We prepare targeted search links you open yourself. Internshala, LinkedIn, Indeed and Glassdoor listings also appear in your results through Google Jobs once its key is set.', mode: ['external'] },
  ];

  return (
    <div>
      <PageHeader title="Search internships" description="We search every selected source at the same time. One slow or failing source never stops the others." />

      {running && (
        <Card className="mb-6 flex flex-col gap-3 border-brand-200 bg-brand-50/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm text-brand-900"><Radar className="size-4 animate-pulse" /> A search is running right now.</p>
          <Link to={`/search/${running._id}`} className="text-sm font-medium text-brand-700 hover:underline">View progress</Link>
        </Card>
      )}
      {!resume.data?.resume && (
        <Card className="mb-6 flex items-start gap-3 border-amber-200 bg-amber-50/60 p-4">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <p className="text-sm text-amber-900">
            No CV uploaded. Matching works best with your skills. <Link to="/cv" className="font-medium underline">Upload your CV</Link>
          </p>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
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
            {sources.data?.query.variants.length ? (
              <p className="mt-4 text-xs text-zinc-500">
                Also searching variations like: {sources.data.query.variants.slice(0, 6).join(' · ')}
              </p>
            ) : null}
          </Card>

          {groups.map((g) => {
            const list = sources.data!.sources.filter((s) => g.mode.includes(s.mode));
            return (
              <Card key={g.title} className="p-5">
                <SectionTitle title={g.title} description={g.desc} />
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
            <Button size="lg" className="mt-5 w-full" icon={<Play className="size-4" />} loading={start.isPending} disabled={!!running || (!roles.length && !resume.data?.resume) || !selected.length} onClick={() => start.mutate()}>
              Start search
            </Button>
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
