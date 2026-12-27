import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, KeyRound, PlugZap, RefreshCw } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { SourceInfo, SourceStatus, SourceTestResult } from '../lib/types';
import { timeAgo } from '../lib/format';
import { Button, Card, ErrorState, PageHeader, PageSkeleton } from '../components/ui';
import { useSources } from '../hooks/useSources';
import { SOURCE_STATUS, SourceStatusBadge } from '../components/SourceStatus';
import { summarizeSourceChecks } from '../lib/sourceChecks';

/** Last good check, last time listings were found, and a failed later attempt: three different dates. */
function CheckTimes({ s }: { s: SourceInfo }) {
  const c = summarizeSourceChecks(s);
  const via = s.lastTrigger === 'test' ? ' (test)' : '';
  if (c.kind === 'not_queried') return <span className="text-zinc-400">Not queried</span>;
  if (c.kind === 'never_checked') return <span className="text-zinc-400">Never checked</span>;
  if (c.kind === 'never_succeeded') {
    return (
      <>
        <span className="text-zinc-400">No successful check</span>
        <p className="text-xs text-red-600">last attempt failed {timeAgo(c.lastAttemptAt)}</p>
      </>
    );
  }
  return (
    <>
      {timeAgo(c.lastCheckedAt)}
      {!c.lastAttemptFailedAt && <span className="text-xs text-zinc-400">{via}</span>}
      {s.freshUntil && <p className="text-xs text-zinc-400">answer reused until {new Date(s.freshUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>}
      <p className="text-xs text-zinc-400">{c.lastResultsAt ? `listings found ${timeAgo(c.lastResultsAt)}` : 'no listings found yet'}</p>
      {c.lastAttemptFailedAt && <p className="text-xs text-red-600">last attempt failed {timeAgo(c.lastAttemptFailedAt)}</p>}
    </>
  );
}

const ORDER: SourceStatus[] = ['searchable', 'no_results', 'not_tested', 'rate_limited', 'structure_changed', 'error', 'unavailable', 'needs_key', 'not_permitted', 'external', 'needs_authorization', 'login_required', 'robots_disallowed', 'terms_restricted'];

export default function Sources() {
  const qc = useQueryClient();
  const catalog = useSources();
  const q = { ...catalog, data: catalog.data?.sources };
  const [results, setResults] = useState<Record<string, SourceTestResult>>({});
  const [testing, setTesting] = useState<string | null>(null);

  const testOne = useMutation({
    mutationFn: async (key: string) => (await api.post<{ result: SourceTestResult }>(`/sources/${key}/test`, undefined, { timeout: 120_000 })).data.result,
    onMutate: (key) => setTesting(key),
    onSuccess: (r) => {
      setResults((prev) => ({ ...prev, [r.key]: r }));
      if (r.error) toast.error(`${r.name}: ${r.error}`);
      else toast.success(`${r.name}: ${r.count} listing${r.count === 1 ? '' : 's'} in ${(r.durationMs / 1000).toFixed(1)}s`);
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => {
      setTesting(null);
      qc.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  const testAll = useMutation({
    mutationFn: async () => (await api.post<{ results: SourceTestResult[] }>('/sources/test', undefined, { timeout: 180_000 })).data.results,
    onSuccess: (rs) => {
      setResults(Object.fromEntries(rs.map((r) => [r.key, r])));
      const ok = rs.filter((r) => r.status === 'searchable').length;
      const tried = rs.filter((r) => r.status !== 'needs_key').length;
      toast.success(`Tested ${tried} source${tried === 1 ? '' : 's'}: ${ok} returned listings.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: ['sources'] }),
  });

  const counts = Object.fromEntries(ORDER.map((s) => [s, q.data?.filter((x) => x.status === s).length ?? 0])) as Record<SourceStatus, number>;
  // Only statuses that some source has right now (and always "Searchable").
  const shown = ORDER.filter((s) => s === 'searchable' || counts[s] > 0);
  const cols = ['', 'lg:grid-cols-1', 'lg:grid-cols-2', 'lg:grid-cols-3', 'lg:grid-cols-4', 'lg:grid-cols-5', 'lg:grid-cols-6'][Math.min(shown.length, 6)];
  const sorted = [...(q.data ?? [])].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));

  return (
    <div>
      <PageHeader
        title="Job sources"
        description="Which websites return real listings right now. Listings come from free official APIs, public feeds and job boards that permit automated reading. Sites that need a login, or allow none of these, get search links you open yourself; their listings are not imported. We never bypass logins or anti-bot protection."
        actions={
          <Button variant="secondary" icon={<RefreshCw className={`size-4 ${testAll.isPending ? 'animate-spin' : ''}`} />} loading={testAll.isPending} onClick={() => testAll.mutate()}>
            {testAll.isPending ? 'Testing sources…' : 'Refresh sources'}
          </Button>
        }
      />

      <div className={`mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 ${cols}`}>
        {shown.map((s) => (
          <Card key={s} className="p-3.5">
            <p className="text-xs text-zinc-500">{SOURCE_STATUS[s].label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{counts[s]}</p>
          </Card>
        ))}
      </div>

      {q.isLoading && <PageSkeleton rows={3} />}
      {q.isError && <ErrorState title="Could not load the job sources" error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && (
        <Card className="overflow-hidden">
          {/* relative: keeps the visually hidden header cell inside the scroll area on small screens */}
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">Integration status</th>
                  <th className="px-4 py-2.5 font-medium">Last check</th>
                  <th className="px-4 py-2.5 font-medium">Results</th>
                  <th className="px-4 py-2.5 font-medium sr-only">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {sorted.map((s) => {
                  const r = results[s.key];
                  // Link-only sources have nothing to test: their row shows the search links themselves.
                  const canTest = s.mode !== 'external' && s.status !== 'needs_key';
                  return (
                    <tr key={s.key} className="align-top">
                      <td className="px-4 py-3">
                        <a href={s.homepage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-zinc-900 hover:text-brand-700">
                          {s.name} <ExternalLink className="size-3 text-zinc-400" />
                        </a>
                        <p className="mt-0.5 text-xs text-zinc-500">{s.method} · {s.regions.join(', ')}</p>
                        <p className="mt-1 max-w-md text-xs text-zinc-500">
                          {s.accessNotes}
                          {s.policyUrl && (
                            <> <a href={s.policyUrl} target="_blank" rel="noopener noreferrer" className="link underline" aria-label={`Policy details for ${s.name}`}>Policy details</a></>
                          )}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <SourceStatusBadge status={s.status} />
                        <p className={`mt-1 max-w-xs text-xs ${s.status === 'error' || s.status === 'unavailable' ? 'text-red-600' : s.status === 'needs_key' ? 'text-amber-700' : 'text-zinc-500'}`}>
                          {s.status === 'needs_key' ? (
                            <span className="inline-flex items-start gap-1"><KeyRound className="mt-0.5 size-3 shrink-0" /> {s.statusNote}</span>
                          ) : (
                            s.statusNote
                          )}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-zinc-700">
                        <CheckTimes s={s} />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-zinc-700">
                        {s.mode === 'external' ? (
                          <ul className="max-w-[240px] space-y-1 text-xs">
                            {s.externalLinks.slice(0, 3).map((l) => (
                              <li key={l.url}>
                                <a href={l.url} target="_blank" rel="noopener noreferrer" className="link">{l.label}</a>
                              </li>
                            ))}
                          </ul>
                        ) : s.lastRunAt && s.lastStatus === 'ok' ? <>{s.lastCount}{s.lastDurationMs !== undefined && <span className="block whitespace-nowrap text-xs text-zinc-400">in {(s.lastDurationMs / 1000).toFixed(1)}s</span>}</> : <span className="text-zinc-400">—</span>}
                        {r && r.internships !== undefined && !r.error ? <span className="ml-1 text-xs text-zinc-500">· {r.internships} internship{r.internships === 1 ? '' : 's'}</span> : null}
                        {r?.samples.length ? (
                          <ul className="mt-1 max-w-[220px] space-y-0.5 text-xs text-zinc-500">
                            {r.samples.map((x) => (
                              <li key={x.applyUrl} className="truncate">
                                <a href={x.applyUrl} target="_blank" rel="noopener noreferrer" className="hover:text-brand-700 hover:underline">{x.title}</a> · {x.company}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                      <td className="space-y-1.5 px-4 py-3 text-right">
                        {canTest && (
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={<PlugZap className="size-3.5" />}
                            loading={testing === s.key}
                            disabled={testAll.isPending || (testing !== null && testing !== s.key)}
                            onClick={() => testOne.mutate(s.key)}
                          >
                            Test connection
                          </Button>
                        )}
                        {/* Opens the source's own search for the user's roles (its first prepared search link). */}
                        <a
                          href={s.externalLinks[0]?.url ?? s.homepage}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-end gap-1 text-xs font-medium text-brand-700 hover:underline"
                        >
                          Search on site <ExternalLink className="size-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <p className="mt-4 text-xs text-zinc-500">
        "Test connection" sends one real request with a broad internship query ("Software Engineer Intern") and records the result. A source is only marked Searchable after it has
        returned real listings. Sites that don't allow automated reading show search links instead: open one, then add a listing you like with Import job. Provider responses are cached for 1–6 hours to
        respect rate limits.
      </p>
    </div>
  );
}
