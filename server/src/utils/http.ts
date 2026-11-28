import net from 'node:net';
import dns from 'node:dns/promises';
import robotsParser from 'robots-parser';
import { AppError } from './errors.js';

export const USER_AGENT = 'InternshipFinder/1.0 (personal job-search assistant; respects robots.txt)';

export interface HttpClient {
  getJson<T = unknown>(url: string, opts?: RequestOpts): Promise<T>;
  getText(url: string, opts?: RequestOpts): Promise<string>;
  postJson<T = unknown>(url: string, body: unknown, opts?: RequestOpts): Promise<T>;
}

export interface RequestOpts {
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** Cache the response in memory for this many seconds. */
  cacheTtlSec?: number;
}

const cache = new Map<string, { at: number; ttl: number; body: string }>();
const MAX_CACHE_ENTRIES = 200;

function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > hit.ttl * 1000) {
    cache.delete(key);
    return undefined;
  }
  return hit.body;
}

function cacheSet(key: string, body: string, ttl: number) {
  if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), ttl, body });
}

export function clearHttpCache() {
  cache.clear();
}

async function request(url: string, init: RequestInit, opts: RequestOpts = {}): Promise<string> {
  const cacheKey = `${init.method ?? 'GET'} ${url} ${init.body ?? ''}`;
  if (opts.cacheTtlSec) {
    const hit = cacheGet(cacheKey);
    if (hit !== undefined) return hit;
  }
  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/xml, text/html;q=0.8, */*;q=0.5', ...opts.headers },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
    redirect: 'follow',
  });
  if (!res.ok) throw new AppError(502, `HTTP ${res.status} from ${new URL(url).hostname}`, 'UPSTREAM_ERROR');
  const body = await res.text();
  if (opts.cacheTtlSec) cacheSet(cacheKey, body, opts.cacheTtlSec);
  return body;
}

export const http: HttpClient = {
  async getJson<T>(url: string, opts?: RequestOpts) {
    return JSON.parse(await request(url, { method: 'GET' }, opts)) as T;
  },
  getText(url: string, opts?: RequestOpts) {
    return request(url, { method: 'GET' }, opts);
  },
  async postJson<T>(url: string, body: unknown, opts?: RequestOpts) {
    const text = await request(
      url,
      { method: 'POST', body: JSON.stringify(body) },
      { ...opts, headers: { 'Content-Type': 'application/json', ...opts?.headers } },
    );
    return JSON.parse(text) as T;
  },
};

/* ---------- Safety checks for fetching user-supplied URLs ---------- */

/** Address ranges that are never reachable as a public website. */
const BLOCKED_V4 = new net.BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (cloud metadata lives here)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const) {
  BLOCKED_V4.addSubnet(prefix, bits, 'ipv4');
}

const BLOCKED_V6 = new net.BlockList();
for (const [prefix, bits] of [
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard-only
  ['2001::', 32], // Teredo (embeds an obfuscated IPv4)
  ['2001:db8::', 32], // documentation
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED_V6.addSubnet(prefix, bits, 'ipv6');
}

/** Expands an IPv6 address to its 16 bytes, or returns null when it cannot be parsed. */
function ipv6Bytes(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0];
  let tail: number[] | null = null;
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (!net.isIPv4(dotted[2])) return null;
    tail = dotted[2].split('.').map(Number);
    s = `${dotted[1]}0:0`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  const bytes = groups.flatMap((g) => {
    const n = parseInt(g, 16);
    return [n >> 8, n & 0xff];
  });
  if (tail) bytes.splice(12, 4, ...tail);
  return bytes;
}

/** Returns the IPv4 address carried inside an IPv6 one (mapped, compatible, NAT64, 6to4), if any. */
function embeddedIpv4(b: number[]): string | null {
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (bytes: number[]) => bytes.join('.');
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible, also covers :: and ::1)
  if (zero(0, 10) && ((b[10] === 0xff && b[11] === 0xff) || (b[10] === 0 && b[11] === 0))) return v4(b.slice(12));
  // ::ffff:0:a.b.c.d (SIIT translated)
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return v4(b.slice(12));
  // 64:ff9b::a.b.c.d (well-known NAT64 prefix)
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return v4(b.slice(12));
  // 2002:aabb:ccdd::/48 (6to4)
  if (b[0] === 0x20 && b[1] === 0x02) return v4(b.slice(2, 6));
  return null;
}

/** True for any address that is not a normal public unicast address. Unparseable input counts as private. */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return BLOCKED_V4.check(ip, 'ipv4');
  const bytes = net.isIPv6(ip.split('%')[0]) ? ipv6Bytes(ip) : null;
  if (!bytes) return true;
  const inner = embeddedIpv4(bytes);
  if (inner) return BLOCKED_V4.check(inner, 'ipv4');
  return BLOCKED_V6.check(ip.split('%')[0], 'ipv6');
}

/** Blocks SSRF: only public http(s) hosts may be fetched on a user's behalf. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError(400, 'That is not a valid URL', 'BAD_URL');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new AppError(400, 'Only http and https links are allowed', 'BAD_URL');
  if (u.username || u.password) throw new AppError(400, 'Links with credentials are not allowed', 'BAD_URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new AppError(400, 'Private addresses are not allowed', 'BAD_URL');
  }
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new AppError(400, 'Could not resolve that website', 'BAD_URL');
  if (addrs.some(isPrivateIp)) throw new AppError(400, 'Private addresses are not allowed', 'BAD_URL');
  return u;
}

/**
 * fetch() for user-supplied URLs: follows redirects manually and re-checks
 * every hop, so a public link cannot redirect us into a private network.
 */
export async function safeFetch(rawUrl: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch, maxRedirects = 5): Promise<Response> {
  let current = (await assertPublicUrl(rawUrl)).toString();
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await fetchImpl(current, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = (await assertPublicUrl(new URL(res.headers.get('location')!, current).toString())).toString();
      continue;
    }
    Object.defineProperty(res, 'url', { value: current, configurable: true });
    return res;
  }
  throw new AppError(400, 'Too many redirects', 'BAD_URL');
}

const robotsCache = new Map<string, { at: number; robots: ReturnType<typeof robotsParser> | null }>();

/** Returns true when robots.txt allows our user agent to fetch the URL (or has no robots.txt). */
export async function robotsAllows(rawUrl: string): Promise<boolean> {
  const u = new URL(rawUrl);
  const robotsUrl = `${u.protocol}//${u.host}/robots.txt`;
  let entry = robotsCache.get(robotsUrl);
  if (!entry || Date.now() - entry.at > 6 * 3600 * 1000) {
    let robots: ReturnType<typeof robotsParser> | null = null;
    try {
      // safeFetch re-checks every redirect hop, so robots.txt cannot bounce us into a private network.
      const res = await safeFetch(robotsUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) robots = robotsParser(robotsUrl, await res.text());
      else if (res.status === 401 || res.status === 403) robots = robotsParser(robotsUrl, 'User-agent: *\nDisallow: /');
    } catch {
      robots = null; // unreachable robots.txt: treat as no restrictions
    }
    entry = { at: Date.now(), robots };
    robotsCache.set(robotsUrl, entry);
  }
  if (!entry.robots) return true;
  return entry.robots.isAllowed(rawUrl, 'InternshipFinder') !== false;
}
