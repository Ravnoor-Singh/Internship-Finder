import { isPrivateIp } from './http.js';

/**
 * Checks for the link a listing sends people to. Providers hand us URLs, so a
 * listing is only stored when its link is a normal public web page:
 * http(s) only, no embedded credentials, no local or private hosts, and not a
 * search-results page (a Google search is not a job posting).
 */

/** Pure tracking parameters, removed from stored links. Parameters a site may need (ref, source, ...) are kept. */
const TRACKING = /^(utm_[a-z_]+|gclid|dclid|fbclid|msclkid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|yclid|ttclid)$/i;

/** Search engines whose result pages are sometimes returned instead of a posting. */
function isSearchResultsPage(u: URL): boolean {
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (/^google\.[a-z.]+$/.test(host) && (u.pathname === '/search' || u.pathname.startsWith('/search/') || u.searchParams.has('ibp'))) return true;
  if ((host === 'bing.com' && u.pathname.startsWith('/search')) || host === 'duckduckgo.com' || (host === 'search.yahoo.com')) return true;
  return false;
}

/** Why a listing link cannot be used, or null when it is fine. */
export function listingUrlProblem(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return 'missing link';
  if (raw.length > 2048) return 'link is too long';
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return 'malformed link';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return `unsafe link type (${u.protocol.replace(':', '')})`;
  if (u.username || u.password) return 'link contains credentials';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return 'link points to a local host';
  if ((/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) && isPrivateIp(host)) return 'link points to a private address';
  if (!host.includes('.') && !host.includes(':')) return 'link has no public domain';
  if (isSearchResultsPage(u)) return 'link is a search-results page, not a posting';
  return null;
}

/** The link without pure tracking parameters (utm_*, gclid, fbclid...) and without a fragment. */
export function cleanListingUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.hash = '';
    return u.toString();
  } catch {
    return raw;
  }
}
