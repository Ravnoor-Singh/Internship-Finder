import { AlertTriangle, Ban, Bot, CheckCircle2, CircleDashed, ExternalLink, FileWarning, Gauge, KeyRound, Lock, Scale, SearchX, ShieldQuestion, XCircle } from 'lucide-react';
import type { SourceStatus } from '../lib/types';
import { Badge } from './ui';

export const SOURCE_STATUS: Record<SourceStatus, { label: string; tone: 'green' | 'amber' | 'neutral' | 'red' | 'blue'; icon: typeof CheckCircle2; help: string }> = {
  searchable: { label: 'Searchable', tone: 'green', icon: CheckCircle2, help: 'Returned real listings in its last request. Its results appear in your dashboard.' },
  no_results: { label: 'No results', tone: 'amber', icon: SearchX, help: 'The request worked, but the provider returned no listings. Its search links are still available.' },
  not_tested: { label: 'Not tested', tone: 'blue', icon: CircleDashed, help: 'Implemented and ready, but not verified yet. Run a search or "Test connection".' },
  needs_key: { label: 'Needs configuration', tone: 'amber', icon: KeyRound, help: 'Implemented, but not set up on this server yet. It is skipped until then.' },
  external: { label: 'External search', tone: 'neutral', icon: ExternalLink, help: 'Opens a targeted search on the website. Its listings are not imported into your dashboard.' },
  login_required: { label: 'Login required', tone: 'neutral', icon: Lock, help: 'The site needs a login, so it is never searched automatically. Its search links open the site for you to sign in.' },
  terms_restricted: { label: 'Terms restricted', tone: 'neutral', icon: Scale, help: 'The site’s terms do not allow automated collection. Its search links open the site for you.' },
  robots_disallowed: { label: 'Robots disallowed', tone: 'neutral', icon: Bot, help: 'The site’s robots.txt does not allow reading its listings. Its search links open the site for you.' },
  needs_authorization: { label: 'Needs authorization', tone: 'neutral', icon: ShieldQuestion, help: 'Permission could not be confirmed, so the site is not read. Its search links open the site for you.' },
  not_permitted: { label: 'Not permitted', tone: 'neutral', icon: Ban, help: 'The site does not allow automated reading. We never work around that; its search links are still available.' },
  structure_changed: { label: 'Structure changed', tone: 'amber', icon: FileWarning, help: 'The page layout changed, so its listings cannot be read until the reader is updated. Other sources still work.' },
  rate_limited: { label: 'Rate limited', tone: 'amber', icon: Gauge, help: 'The provider refused more requests for now. Cached results and search links are used until it recovers.' },
  error: { label: 'Connection error', tone: 'red', icon: AlertTriangle, help: 'The last request to this provider failed. Other sources still work.' },
  unavailable: { label: 'Temporarily unavailable', tone: 'red', icon: XCircle, help: 'Failed several times in a row, so it is unlikely to return results right now.' },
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
