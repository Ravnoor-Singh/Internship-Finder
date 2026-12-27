import { Job, type JobDoc } from '../models/index.js';
import { USER_AGENT, assertPublicUrl, pinnedFetch, robotsAllows, safeFetch } from '../utils/http.js';

const EXPIRED_TEXT =
  /(no longer (accepting applications|available|open|active)|job (has )?(expired|closed)|position (has been )?(filled|closed)|this (job|posting|position|listing) (is )?(no longer|has (been )?(closed|expired|removed))|vacancy (has )?closed|applications? (are |is )?closed)/i;

export interface VerifyOutcome {
  status: 'active' | 'possibly_expired' | 'expired' | 'unverified';
  httpStatus?: number;
  note: string;
}

/**
 * Checks a job's application link politely (robots.txt respected, one request,
 * short timeout). Temporary failures never mark a job as expired.
 */
export async function checkUrl(url: string, previousFailCount = 0, fetchImpl: typeof fetch = pinnedFetch): Promise<VerifyOutcome & { failCount: number }> {
  try {
    await assertPublicUrl(url);
  } catch {
    return { status: 'unverified', note: 'Link is not a public web address.', failCount: previousFailCount };
  }
  if (!(await robotsAllows(url, fetchImpl))) {
    return { status: 'unverified', note: "The site does not allow automated checks. Open the link to confirm.", failCount: previousFailCount };
  }
  let res: Response;
  try {
    res = await safeFetch(
      url,
      { method: 'GET', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(12000) },
      fetchImpl,
    );
  } catch {
    return { status: 'unverified', note: 'The site could not be reached right now (temporary). Status unchanged.', failCount: previousFailCount };
  }
  const code = res.status;
  if (code === 404 || code === 410) {
    const failCount = previousFailCount + 1;
    return {
      status: failCount >= 2 ? 'expired' : 'possibly_expired',
      httpStatus: code,
      note: failCount >= 2 ? `Page returned ${code} on ${failCount} checks.` : `Page returned ${code}; will re-check before marking expired.`,
      failCount,
    };
  }
  if (code === 401 || code === 403 || code === 429) {
    return { status: 'unverified', httpStatus: code, note: 'The site blocks automated checks. Open the link to confirm.', failCount: previousFailCount };
  }
  if (code >= 500) {
    return { status: 'unverified', httpStatus: code, note: `The site had a temporary error (${code}).`, failCount: previousFailCount };
  }
  if (code >= 200 && code < 400) {
    const body = (await res.text().catch(() => '')).slice(0, 300_000);
    if (EXPIRED_TEXT.test(body)) {
      return { status: 'possibly_expired', httpStatus: code, note: 'The page says the job may be closed.', failCount: previousFailCount };
    }
    return { status: 'active', httpStatus: code, note: 'Link opens normally.', failCount: 0 };
  }
  return { status: 'unverified', httpStatus: code, note: `Unexpected response ${code}.`, failCount: previousFailCount };
}

export async function verifyJob(job: JobDoc, force = false): Promise<JobDoc> {
  const last = job.verification?.lastCheckedAt;
  if (!force && last && Date.now() - new Date(last).getTime() < 6 * 3600e3) return job;
  const out = await checkUrl(job.applyUrl, job.verification?.failCount ?? 0);
  // Keep a known-good status if the check was inconclusive.
  const keep = out.status === 'unverified' && job.verification?.status && job.verification.status !== 'unverified';
  job.set('verification', {
    status: keep ? job.verification!.status : out.status,
    lastCheckedAt: new Date(),
    httpStatus: out.httpStatus,
    failCount: out.failCount,
    note: out.note,
  });
  await job.save();
  return job;
}

export async function verifyJobsByIds(ids: string[], force = false) {
  const jobs = await Job.find({ _id: { $in: ids } }).limit(50);
  const results = [];
  for (const j of jobs) results.push(await verifyJob(j, force));
  return results;
}
