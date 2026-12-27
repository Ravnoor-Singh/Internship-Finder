import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, KeyRound, PlugZap, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { SourceInfo, SourceStatus, SourceTestResult, SourceTestSummary } from '../lib/types';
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The numbers of the last request that worked. An empty answer is a working connection, not a missing number. */
function LastResults({ s }: { s: SourceInfo }) {
  if (!s.runnable || !s.lastRunAt || s.lastStatus !== 'ok') return <span className="text-zinc-400">—</span>;
  return (
    <>
      {s.lastCount ? plural(s.lastCount, 'listing') : 'Connected — no matching listings'}
      {s.lastCount > 0 && s.lastInternships !== undefined && <p className="text-xs text-zinc-500">{plural(s.lastInternships, 'internship')} among them</p>}
      <p className="text-xs text-zinc-400">
        {[s.lastDurationMs !== undefined && `in ${(s.lastDurationMs / 1000).toFixed(1)}s`, s.lastCached && 'saved answer reused', s.lastPartial && 'partial list'].filter(Boolean).join(' · ')}
      </p>
    </>
  );
}

/** What the last test in this visit returned. Only a real, successful request has samples. */
function TestDetails({ r }: { r: SourceTestResult }) {
  if (r.error || r.policyCheck) return null;
  return (
    <>
      {r.parsed !== undefined && r.parsed > r.count && <p className="mt-1 text-xs text-zinc-500">{plural(r.parsed, 'listing')} read; {r.count} fit the test search</p>}
      {r.cached && <p className="mt-1 text-xs text-zinc-500">Saved answer reused{r.readAt ? `; site read ${timeAgo(r.readAt)}` : '; the source was not asked again'}</p>}
      {r.samples.length > 0 && (
        <ul className="mt-1 max-w-[240px] space-y-1 text-xs text-zinc-500" aria-label={`Sample listings from ${r.name}`}>
          {r.samples.map((x) => (
            <li key={x.applyUrl}>
              <a href={x.applyUrl} target="_blank" rel="noopener noreferrer" className="link">{x.title}</a> · {x.company}{x.location && ` · ${x.location}`}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PolicyResult({ r }: { r: SourceTestResult }) {
  if (!r.policyCheck) return null;
  return (
    <div className="mt-2 w-60 rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 text-xs text-zinc-600">
      <p className="font-medium text-zinc-800">Policy check only — no scrape request was sent</p>
      <p className="mt-1">
        Decision: {SOURCE_STATUS[r.policyCheck.decision].label}, from <a href={r.policyCheck.url} target="_blank" rel="noopener noreferrer" className="link underline">the site’s own rules</a> (read on {r.policyCheck.checkedOn}).
      </p>
      <p className="mt-1">To import automatically: {r.policyCheck.needed}</p>
      {r.linkCheck && <p className="mt-1">{r.error ?? `All ${r.linkCheck.total} links to the site are valid.`} You can add a listing from there with Import job.</p>}
    </div>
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
    onMutate: (key) => {
      setTesting(key);
      // An older result must not look like the outcome of this test.
      setResults(({ [key]: _old, ...rest }) => rest);
    },
    onSuccess: (r) => {
      setResults((prev) => ({ ...prev, [r.key]: r }));
      if (r.error) toast.error(`${r.name}: ${r.error}`);
      else if (r.policyCheck) toast.info(`${r.name}: ${SOURCE_STATUS[r.status].label}. Policy check only — no scrape request was sent.`);
      else if (r.status === 'needs_key') toast.warning(`${r.name}: ${r.note}`);
      else if (!r.count) toast.info(`${r.name}: Connected — no matching listings`);
      else toast.success(`${r.name}: ${plural(r.count, 'listing')} in ${(r.durationMs / 1000).toFixed(1)}s`);
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => {
      setTesting(null);
      qc.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  const testAll = useMutation({
    mutationFn: async () => (await api.post<{ results: SourceTestResult[]; summary: SourceTestSummary }>('/sources/test', undefined, { timeout: 180_000 })).data,
    onMutate: () => setResults({}),
    onSuccess: ({ results: rs }) => setResults(Object.fromEntries(rs.map((r) => [r.key, r]))),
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
          <Button variant="secondary" icon={<RefreshCw className={`size-4 ${testAll.isPending ? 'animate-spin' : ''}`} />} loading={testAll.isPending} disabled={testing !== null} onClick={() => testAll.mutate()}>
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

      <div role="status">
        {testAll.data && !testAll.isPending && (
          <Card className="mb-6 p-3.5 text-sm text-zinc-700">
            <span className="font-medium text-zinc-900">Refresh finished:</span> {testAll.data.summary.withListings} returned listings, {testAll.data.summary.empty} connected with no matching listings, {testAll.data.summary.failed} failed.
            {' '}Not tested: {testAll.data.summary.policyOnly} because of site policy, {testAll.data.summary.needsConfiguration} not set up on this server.
          </Card>
        )}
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
                  // Link-only sites are never contacted: their button shows the recorded policy.
                  const external = s.mode === 'external';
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
                        {external ? (
                          <>
                            <ul className="max-w-[240px] space-y-1 text-xs">
                              {s.externalLinks.slice(0, 3).map((l) => (
                                <li key={l.url}>
                                  <a href={l.url} target="_blank" rel="noopener noreferrer" className="link">{l.label}</a>
                                </li>
                              ))}
                            </ul>
                            {r && <PolicyResult r={r} />}
                          </>
                        ) : (
                          <>
                            <LastResults s={s} />
                            {r && <TestDetails r={r} />}
                          </>
                        )}
                      </td>
                      <td className="space-y-1.5 px-4 py-3 text-right">
                        {(external || s.runnable) && (
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={external ? <ShieldCheck className="size-3.5" /> : <PlugZap className="size-3.5" />}
                            aria-label={`${external ? 'Check access status' : 'Test connection'}: ${s.name}`}
                            loading={testing === s.key}
                            disabled={testAll.isPending || (testing !== null && testing !== s.key)}
                            onClick={() => testOne.mutate(s.key)}
                          >
                            {external ? 'Check access status' : 'Test connection'}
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
        returned real listings. "Check access status" shows why a site is not read automatically, without contacting it: open one of its search links, then add a listing you like with Import job. Provider responses are cached for 1–6 hours to
        respect rate limits.
      </p>
    </div>
  );
}
