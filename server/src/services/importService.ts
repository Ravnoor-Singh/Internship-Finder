import { USER_AGENT, assertPublicUrl, pinnedFetch, robotsAllows, safeFetch } from '../utils/http.js';
import { AppError } from '../utils/errors.js';
import { htmlToText, decodeEntities } from '../utils/text.js';
import { countryFromCode, parseLocation } from '../utils/geo.js';
import {
  inferDuration,
  inferEmploymentType,
  inferExperienceLevel,
  inferWorkMode,
  looksLikeInternship,
  parseDate,
  parseStipend,
  type StipendInfo,
} from '../utils/jobParse.js';
import type { RawJob } from '../integrations/sources/types.js';

/**
 * Manual import: the user pastes a job URL. We fetch that single page (if
 * robots.txt allows) and read schema.org JobPosting data or page metadata.
 * Missing fields are left empty – the user can fill them in; nothing is guessed.
 */

type Json = Record<string, unknown>;

function findJobPosting(node: unknown): Json | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = findJobPosting(n);
      if (f) return f;
    }
    return null;
  }
  const obj = node as Json;
  const type = obj['@type'];
  if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) return obj;
  if (obj['@graph']) return findJobPosting(obj['@graph']);
  return null;
}

function str(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (v && typeof v === 'object' && 'name' in (v as Json)) return str((v as Json).name);
  return '';
}

function meta(html: string, name: string): string {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i');
  return decodeEntities(html.match(re)?.[1] ?? html.match(re2)?.[1] ?? '');
}

function salaryFromSchema(s: unknown): StipendInfo | undefined {
  if (!s || typeof s !== 'object') return undefined;
  const o = s as Json;
  const value = (o.value ?? {}) as Json;
  const min = Number(value.minValue ?? value.value ?? 0) || undefined;
  const max = Number(value.maxValue ?? value.value ?? 0) || undefined;
  const unit = String(value.unitText ?? '').toLowerCase();
  const period = unit.startsWith('hour') ? 'hour' : unit.startsWith('week') ? 'week' : unit.startsWith('month') ? 'month' : unit.startsWith('year') ? 'year' : 'unknown';
  const currency = str(o.currency) || undefined;
  if (!min && !max) return undefined;
  return { min: min ?? max, max: max ?? min, currency, period, disclosed: Boolean(currency), unpaid: false };
}

export interface ImportPreview extends RawJob {
  extractedFrom: 'json-ld' | 'meta';
}

export async function extractFromUrl(rawUrl: string, fetchImpl: typeof fetch = pinnedFetch): Promise<ImportPreview> {
  const url = await assertPublicUrl(rawUrl);
  if (!(await robotsAllows(url.toString(), fetchImpl))) {
    throw new AppError(422, "This website does not allow automated reading (robots.txt). Please enter the details manually.", 'ROBOTS_DISALLOWED');
  }
  let res: Response;
  try {
    res = await safeFetch(
      url.toString(),
      { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(15000) },
      fetchImpl,
    );
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(502, 'Could not open that page. Check the link or enter the details manually.', 'FETCH_FAILED');
  }
  if (res.status === 401 || res.status === 403) {
    throw new AppError(422, 'That page needs a login or blocks automated access. Please enter the details manually.', 'BLOCKED');
  }
  if (!res.ok) throw new AppError(422, `The page returned an error (${res.status}).`, 'FETCH_FAILED');
  const html = (await res.text()).slice(0, 2_000_000);
  const finalUrl = res.url || url.toString();

  let posting: Json | null = null;
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      posting = findJobPosting(JSON.parse(m[1].trim()));
      if (posting) break;
    } catch {
      /* ignore malformed blocks */
    }
  }

  if (posting) {
    const title = decodeEntities(str(posting.title));
    const description = htmlToText(str(posting.description));
    const org = posting.hiringOrganization as Json | undefined;
    const company = decodeEntities(str(org?.name) || str(org));
    const locs = ([] as unknown[]).concat(posting.jobLocation ?? []);
    const locText = locs
      .map((l) => {
        const a = ((l as Json)?.address ?? {}) as Json;
        return [str(a.addressLocality), str(a.addressRegion), countryFromCode(str(a.addressCountry))].filter(Boolean).join(', ');
      })
      .filter(Boolean)
      .join('; ');
    const remote = /TELECOMMUTE/i.test(str(posting.jobLocationType));
    const applicantReq = ([] as unknown[]).concat(posting.applicantLocationRequirements ?? []).map(str).join(', ');
    const geo = parseLocation(`${locText} ${applicantReq}`);
    const empType = ([] as unknown[]).concat(posting.employmentType ?? []).map(str).join(' ');
    const isIntern = looksLikeInternship(title, empType);
    const mode = remote ? 'remote' : inferWorkMode(title, locText, description.slice(0, 2000));
    return {
      extractedFrom: 'json-ld',
      externalId: finalUrl,
      title,
      company: company || new URL(finalUrl).hostname,
      companyLogo: str(org?.logo) || undefined,
      companyUrl: str(org?.sameAs) || undefined,
      description,
      location: remote ? `Remote${applicantReq ? ` (${applicantReq})` : ''}` : locText,
      countries: geo.countries,
      workMode: mode === 'unknown' && locText ? 'onsite' : mode,
      remoteScope: remote ? (applicantReq ? 'restricted' : 'unknown') : 'unknown',
      remoteRegions: geo.regions,
      employmentType: isIntern ? 'internship' : inferEmploymentType(empType, title),
      isInternship: isIntern,
      experienceLevel: inferExperienceLevel(title, description.slice(0, 2000)),
      duration: inferDuration(description),
      stipend: salaryFromSchema(posting.baseSalary) ?? parseStipend(''),
      postedAt: parseDate(str(posting.datePosted)),
      deadline: parseDate(str(posting.validThrough)),
      applyUrl: finalUrl,
      sourceUrl: finalUrl,
      tags: [],
    };
  }

  const title = meta(html, 'og:title') || decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? '');
  const description = meta(html, 'og:description') || meta(html, 'description');
  if (!title) throw new AppError(422, 'No job details were found on that page. Please enter them manually.', 'NO_DATA');
  const site = meta(html, 'og:site_name');
  const isIntern = looksLikeInternship(title, description);
  return {
    extractedFrom: 'meta',
    externalId: finalUrl,
    title,
    company: site || new URL(finalUrl).hostname.replace(/^www\./, ''),
    description,
    location: '',
    countries: [],
    workMode: inferWorkMode(title, description),
    employmentType: isIntern ? 'internship' : 'unknown',
    isInternship: isIntern,
    experienceLevel: inferExperienceLevel(title, description),
    stipend: { period: 'unknown', disclosed: false, unpaid: false },
    applyUrl: finalUrl,
    sourceUrl: finalUrl,
    tags: [],
  };
}
