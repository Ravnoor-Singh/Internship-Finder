import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, KeyRound, Link2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import type { SourceInfo } from '../lib/types';
import { timeAgo } from '../lib/format';
import { Badge, Card, PageHeader, Skeleton } from '../components/ui';

const MODE: Record<SourceInfo['mode'], { label: string; tone: 'green' | 'blue' | 'amber' | 'neutral' }> = {
  api: { label: 'Official API', tone: 'green' },
  feed: { label: 'Public feed', tone: 'green' },
  'search-api': { label: 'Search provider', tone: 'blue' },
  external: { label: 'External search links', tone: 'neutral' },
};

export default function Sources() {
  const q = useQuery({ queryKey: ['sources'], queryFn: async () => (await api.get<{ sources: SourceInfo[] }>('/sources')).data.sources });
  const counts = {
    direct: q.data?.filter((s) => s.searchable).length ?? 0,
    creds: q.data?.filter((s) => s.mode === 'search-api' && !s.configured).length ?? 0,
    external: q.data?.filter((s) => s.mode === 'external').length ?? 0,
  };
  return (
    <div>
      <PageHeader title="Job sources" description="How each platform is accessed. We only use official APIs, public feeds and permitted search providers, and never bypass logins or anti-bot protection." />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-4"><p className="text-[13px] text-zinc-500">Searched directly</p><p className="mt-1 text-2xl font-semibold tabular-nums">{counts.direct}</p></Card>
        <Card className="p-4"><p className="text-[13px] text-zinc-500">Need API credentials</p><p className="mt-1 text-2xl font-semibold tabular-nums">{counts.creds}</p></Card>
        <Card className="p-4"><p className="text-[13px] text-zinc-500">External search only</p><p className="mt-1 text-2xl font-semibold tabular-nums">{counts.external}</p></Card>
      </div>
      {q.isLoading && <Skeleton className="h-96" />}
      <div className="grid gap-4 md:grid-cols-2">
        {q.data?.map((s) => (
          <Card key={s.key} className="flex flex-col p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <a href={s.homepage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-zinc-900 hover:text-brand-700">
                  {s.name} <ExternalLink className="size-3.5 text-zinc-400" />
                </a>
                <p className="mt-0.5 text-xs text-zinc-500">{s.regions.join(' · ')}</p>
              </div>
              <Badge tone={MODE[s.mode].tone}>{MODE[s.mode].label}</Badge>
            </div>
            <p className="mt-3 text-sm text-zinc-700">{s.description}</p>
            <p className="mt-2 text-[13px] text-zinc-500">{s.accessNotes}</p>
            <div className="mt-auto pt-4 text-[13px]">
              {s.mode === 'external' ? (
                <p className="flex items-center gap-1.5 text-zinc-500"><Link2 className="size-4" /> Search links are shown after each search.</p>
              ) : !s.configured ? (
                <p className="flex items-center gap-1.5 text-amber-700"><KeyRound className="size-4" /> Add {s.requiresCredentials.join(' and ')} to server/.env to enable.</p>
              ) : s.lastStatus === 'ok' ? (
                <p className="flex items-center gap-1.5 text-emerald-700"><CheckCircle2 className="size-4" /> Working · last run {timeAgo(s.lastRunAt)} · {s.lastCount} listings</p>
              ) : s.lastStatus === 'error' ? (
                <p className="flex items-start gap-1.5 text-red-600"><XCircle className="mt-0.5 size-4 shrink-0" /> Last run failed {timeAgo(s.lastRunAt)}: {s.lastError}</p>
              ) : (
                <p className="flex items-center gap-1.5 text-zinc-500"><CheckCircle2 className="size-4" /> Ready · not searched yet</p>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
