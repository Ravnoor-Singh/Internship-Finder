import { AlertTriangle, CheckCircle2, CircleDashed, ExternalLink, KeyRound, XCircle } from 'lucide-react';
import type { SourceStatus } from '../lib/types';
import { Badge } from './ui';

export const SOURCE_STATUS: Record<SourceStatus, { label: string; tone: 'green' | 'amber' | 'neutral' | 'red' | 'blue'; icon: typeof CheckCircle2; help: string }> = {
  searchable: { label: 'Searchable', tone: 'green', icon: CheckCircle2, help: 'Returned real listings in a verified request. Its results appear in your dashboard.' },
  not_tested: { label: 'Not tested', tone: 'blue', icon: CircleDashed, help: 'Implemented and ready, but not verified yet. Run a search or "Test connection".' },
  needs_key: { label: 'Needs API key', tone: 'amber', icon: KeyRound, help: 'Implemented, but the server is missing the API key it needs. It is skipped until the key is added.' },
  external: { label: 'External search', tone: 'neutral', icon: ExternalLink, help: 'Opens a targeted search on the website. Its listings are not imported into your dashboard.' },
  error: { label: 'Connection error', tone: 'red', icon: AlertTriangle, help: 'The last request to this provider failed. Other sources still work.' },
  unavailable: { label: 'Unavailable', tone: 'red', icon: XCircle, help: 'Failed several times in a row, so it is unlikely to return results right now.' },
};

export function SourceStatusBadge({ status }: { status: SourceStatus }) {
  const s = SOURCE_STATUS[status];
  const Icon = s.icon;
  return (
    <Badge tone={s.tone} icon={<Icon className="size-3" />}>
      {s.label}
    </Badge>
  );
}
