import net from 'node:net';
import dns from 'node:dns/promises';
import httpModule from 'node:http';
import httpsModule from 'node:https';
import zlib from 'node:zlib';
import type { LookupFunction } from 'node:net';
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
  /** Reuse the response for this many seconds (this instance's memory, then the cache shared by all instances). */
  cacheTtlSec?: number;
  /** Extra attempts after a network error, 429 or 5xx. Default: 1 for GET, 0 for POST. */
  retries?: number;
  /** Told once per answer whether it was reused from a cache (true) or fetched now (false). */
  onAnswer?: (cached: boolean) => void;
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

/** `check` rejects a wrong answer before it is cached (e.g. an HTML maintenance page instead of JSON). */
async function request(url: string, init: RequestInit, opts: RequestOpts = {}, check?: (body: string) => void): Promise<string> {
  const ttl = opts.cacheTtlSec;
  if (!ttl) {
    const text = await fetchText(url, init, opts);
    opts.onAnswer?.(false);
    return text;
  }
  const cacheKey = `${init.method ?? 'GET'} ${url} ${init.body ?? ''}`;
  const hit = cacheGet(cacheKey);
  if (hit !== undefined) {
    opts.onAnswer?.(true);
    return hit;
  }
  // Imported on use: the cache needs this module's error type.
  const { sharedCache } = await import('../services/sharedCache.js');
  let fetched = false;
  const body = await sharedCache.get(cacheKey, new URL(url).hostname, ttl, async () => {
    fetched = true;
    const text = await fetchText(url, init, opts);
    check?.(text);
    return text;
  });
  opts.onAnswer?.(!fetched);
  cacheSet(cacheKey, body, ttl);
  return body;
}

async function fetchText(url: string, init: RequestInit, opts: RequestOpts): Promise<string> {
  const host = new URL(url).hostname;
  const attempts = opts.retries ?? (init.method === 'POST' ? 0 : 1);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/xml, text/html;q=0.8, */*;q=0.5', ...opts.headers },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
        redirect: 'follow',
      });
    } catch (err) {
      // Network failure or timeout. Never include the URL: some APIs carry keys in it.
      const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
      if (attempt < attempts) {
        await delay(800 * (attempt + 1));
        continue;
      }
      throw new UpstreamError(timedOut ? `${host} did not answer in time` : `Could not connect to ${host}`, timedOut ? 'timeout' : 'network');
    }
    if (res.ok) return res.text();
    const after = Number(res.headers.get('retry-after')) || 0;
    // A provider that asks for a longer pause gets it: this search goes on without it.
    const retryable = (res.status === 429 || res.status >= 500) && after <= 5;
    if (retryable && attempt < attempts) {
      await delay(after > 0 ? after * 1000 : 1000 * 2 ** attempt * (1 + Math.random() / 2));
      continue;
    }
    throw new UpstreamError(`HTTP ${res.status} from ${host}`, UpstreamError.kindFor(res.status), res.status);
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type UpstreamErrorKind = 'auth' | 'rate_limit' | 'not_found' | 'server' | 'http' | 'timeout' | 'network' | 'malformed' | 'blocked' | 'not_permitted' | 'structure_changed';

/** A failed call to a job provider, with a machine-readable kind for clear status messages. */
export class UpstreamError extends AppError {
  constructor(
    message: string,
    public kind: UpstreamErrorKind,
    public upstreamStatus?: number,
  ) {
    super(502, message, 'UPSTREAM_ERROR', { kind, upstreamStatus });
  }
  static kindFor(status: number): UpstreamErrorKind {
    if (status === 401 || status === 403) return 'auth';
    if (status === 429) return 'rate_limit';
    if (status === 404 || status === 410) return 'not_found';
    if (status >= 500) return 'server';
    return 'http';
  }
}

/** The list a provider should have sent. A missing one is a changed format, never an empty answer. */
export function expectList<T>(value: T[] | undefined | null, host: string): T[] {
  if (!Array.isArray(value)) throw new UpstreamError(`${host} answered without its list of jobs`, 'structure_changed');
  return value;
}

const notJson = (url: string) => new UpstreamError(`Unexpected (non-JSON) response from ${new URL(url).hostname}`, 'malformed');

function parseJson<T>(text: string, url: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw notJson(url);
  }
}

export const http: HttpClient = {
  async getJson<T>(url: string, opts?: RequestOpts) {
    return parseJson<T>(
      await request(url, { method: 'GET' }, opts, (body) => {
        if (!/^\s*[[{]/.test(body)) throw notJson(url);
      }),
      url,
    );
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
    return parseJson<T>(text, url);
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

/** Ports a public job page may use. Anything else (SSH, databases, admin panels) is refused. */
const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8443']);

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
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new AppError(400, 'Private addresses are not allowed', 'BAD_URL');
  }
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new AppError(400, 'Could not resolve that website', 'BAD_URL');
  if (addrs.some(isPrivateIp)) throw new AppError(400, 'Private addresses are not allowed', 'BAD_URL');
  if (!ALLOWED_PORTS.has(u.port)) throw new AppError(400, 'Links on unusual ports are not allowed', 'BAD_URL');
  return u;
}

/**
 * DNS lookup for outgoing connections to user-supplied hosts. The addresses
 * are checked at the moment the socket connects, and the socket connects to
 * exactly those addresses, so a domain cannot pass assertPublicUrl and then
 * re-resolve to a private address (DNS rebinding).
 */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dns
    .lookup(hostname, { all: true, family: (options as { family?: number }).family ?? 0 })
    .then((addrs) => {
      if (!addrs.length) throw Object.assign(new Error(`Could not resolve ${hostname}`), { code: 'ENOTFOUND' });
      if (addrs.some((a) => isPrivateIp(a.address))) throw Object.assign(new Error('Private addresses are not allowed'), { code: 'EPRIVATE' });
      if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, addrs);
      else callback(null, addrs[0].address, addrs[0].family);
    })
    .catch((err: NodeJS.ErrnoException) => callback(err, '', 0));
};

/** Largest response body read from a user-supplied URL (after decompression). */
export const MAX_FETCH_BYTES = 3 * 1024 * 1024;
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

/**
 * A minimal fetch() for user-supplied URLs: connects only to the addresses
 * checked by publicOnlyLookup, never follows redirects itself (safeFetch
 * re-checks each hop), and stops reading after MAX_FETCH_BYTES so a huge or
 * compressed ("zip bomb") page cannot exhaust memory.
 */
export async function pinnedFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  const lib = url.protocol === 'https:' ? httpsModule : httpModule;
  const headers: Record<string, string> = { 'Accept-Encoding': 'gzip, deflate, br' };
  new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  return new Promise<Response>((resolve, reject) => {
    const req = lib.request(
      url,
      { method: init.method ?? 'GET', headers, lookup: publicOnlyLookup, agent: false, signal: init.signal ?? undefined },
      (res) => {
        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
        const opts = { maxOutputLength: MAX_FETCH_BYTES };
        const stream =
          encoding === 'gzip' || encoding === 'x-gzip'
            ? res.pipe(zlib.createGunzip(opts))
            : encoding === 'deflate'
              ? res.pipe(zlib.createInflate(opts))
              : encoding === 'br'
                ? res.pipe(zlib.createBrotliDecompress(opts))
                : res;
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          const out = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined || k === 'content-encoding' || k === 'content-length') continue;
            for (const one of Array.isArray(v) ? v : [v]) out.append(k, one);
          }
          const status = res.statusCode && res.statusCode >= 200 && res.statusCode <= 599 ? res.statusCode : 502;
          resolve(new Response(NULL_BODY_STATUS.has(status) ? null : Buffer.concat(chunks), { status, headers: out }));
        };
        stream.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_FETCH_BYTES) {
            // Keep what fits; the rest of a page is never needed.
            chunks.push(c.subarray(0, c.length - (size - MAX_FETCH_BYTES)));
            finish();
            res.destroy();
            return;
          }
          chunks.push(c);
        });
        stream.on('end', finish);
        stream.on('error', (err) => (chunks.length ? finish() : reject(err)));
      },
    );
    req.on('error', reject);
    if (init.body !== undefined && init.body !== null) req.write(init.body as string);
    req.end();
  });
}

/** Sites that do not permit automated reading, or where that could not be confirmed (docs/source-compliance-matrix.md). */
const NO_AUTOMATION =
  /(^|\.)(internshala\.com|linkedin\.com|indeed\.com|glassdoor\.[a-z.]+|joinhandshake\.(com|co\.uk)|aicte-india\.org|hiring\.cafe|hiringcafe\.com|welcometothejungle\.com|wellfound\.com|ycombinator\.com|workatastartup\.com|startup\.jobs)\.?$/i;

/**
 * fetch() for user-supplied URLs: follows redirects manually and re-checks
 * every hop, so a public link cannot redirect us into a private network. The
 * default transport also pins each connection to the checked addresses.
 */
export async function safeFetch(rawUrl: string, init: RequestInit = {}, fetchImpl: typeof fetch = pinnedFetch, maxRedirects = 5): Promise<Response> {
  let current = (await assertPublicUrl(rawUrl)).toString();
  for (let i = 0; i <= maxRedirects; i++) {
    if (NO_AUTOMATION.test(new URL(current).hostname)) throw new AppError(422, 'This website does not allow automated reading. Please enter the details manually.', 'AUTOMATION_NOT_ALLOWED');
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

/** Returns true when robots.txt allows our user agent to fetch the URL (or has no robots.txt). Always false for sites that do not permit automated reading. */
export async function robotsAllows(rawUrl: string, fetchImpl: typeof fetch = pinnedFetch): Promise<boolean> {
  const u = new URL(rawUrl);
  if (NO_AUTOMATION.test(u.hostname)) return false;
  const robotsUrl = `${u.protocol}//${u.host}/robots.txt`;
  let entry = robotsCache.get(robotsUrl);
  if (!entry || Date.now() - entry.at > 6 * 3600 * 1000) {
    let robots: ReturnType<typeof robotsParser> | null = null;
    try {
      // safeFetch re-checks every redirect hop, so robots.txt cannot bounce us into a private network.
      const res = await safeFetch(robotsUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8000) }, fetchImpl);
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
