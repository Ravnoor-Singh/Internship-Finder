// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import type { SourceInfo, SourceTestResult } from '../lib/types';
import Sources from './Sources';

beforeAll(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const now = new Date().toISOString();
const source = (over: Partial<SourceInfo>): SourceInfo => ({
  key: 'hasjob', name: 'Hasjob', homepage: 'https://hasjob.co/', mode: 'scrape', description: '', accessNotes: '', regions: ['India'], internshipFocused: true,
  requiresCredentials: [], missingCredentials: [], configured: true, runnable: true, method: 'Scrapling', status: 'not_tested', statusNote: 'Ready, but not queried yet.',
  lastStatus: 'never', lastCount: 0, consecutiveFailures: 0, externalLinks: [{ label: 'Search it', url: 'https://hasjob.co/?q=intern' }], ...over,
});
const result = (over: Partial<SourceTestResult>): SourceTestResult => ({ key: 'hasjob', name: 'Hasjob', status: 'searchable', note: '', count: 0, durationMs: 1200, checkedAt: now, samples: [], ...over });
const restricted = source({ key: 'internshala', name: 'Internshala', homepage: 'https://internshala.com/', mode: 'external', runnable: false, method: 'External search / manual import', status: 'terms_restricted' });

/** Shows the page. After the first request, the sources are `after` (the health the server stored). */
async function open(before: SourceInfo[], after = before) {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { sources: after, query: { variants: [], queries: [] } } }).mockResolvedValueOnce({ data: { sources: before, query: { variants: [], queries: [] } } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Sources /><Toaster /></MemoryRouter></QueryClientProvider>);
  await screen.findByRole('link', { name: before[0].name });
  return { get, row: (name: string) => within(screen.getByRole('link', { name }).closest('tr')!), user: userEvent.setup() };
}

it('shows real samples, counts and freshness after a successful test, and blocks a second click meanwhile', async () => {
  const { row, user } = await open([source({}), restricted], [source({ status: 'searchable', lastStatus: 'ok', lastRunAt: now, lastSuccessAt: now, lastCount: 4, lastInternships: 3, lastDurationMs: 1200, lastPartial: true })]);
  let answer!: (r: unknown) => void;
  const post = vi.spyOn(api, 'post').mockReturnValue(new Promise((r) => (answer = r)));
  expect(screen.queryByRole('list', { name: /Sample listings/ })).toBeNull(); // nothing before a test
  const button = row('Hasjob').getByRole('button', { name: 'Test connection: Hasjob' });
  await user.click(button);
  await user.click(button);
  await user.click(screen.getByRole('button', { name: 'Refresh sources' }));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][0]).toBe('/sources/hasjob/test');
  answer({ data: { result: result({ count: 4, parsed: 6, internships: 3, cached: true, readAt: now, samples: [{ title: 'Python Intern', company: 'Initech', location: 'Pune', applyUrl: 'https://hasjob.co/initech/1' }] }) } });
  const samples = await screen.findByRole('list', { name: 'Sample listings from Hasjob' });
  expect(within(samples).getByRole('link', { name: 'Python Intern' }).getAttribute('href')).toBe('https://hasjob.co/initech/1');
  expect(samples.textContent).toContain('Initech · Pune');
  await row('Hasjob').findByText('4 listings');
  row('Hasjob').getByText('3 internships among them');
  row('Hasjob').getByText(/in 1\.2s · partial list/);
  row('Hasjob').getByText(/6 listings read; 4 fit/);
  row('Hasjob').getByText(/Saved answer reused; site read/);
});

it('calls an empty answer connected, with no samples', async () => {
  const { row, user } = await open([source({})], [source({ status: 'no_results', lastStatus: 'ok', lastRunAt: now, lastSuccessAt: now })]);
  vi.spyOn(api, 'post').mockResolvedValue({ data: { result: result({ status: 'no_results' }) } });
  await user.click(screen.getByRole('button', { name: 'Test connection: Hasjob' }));
  await row('Hasjob').findByText('Connected — no matching listings');
  row('Hasjob').getByText('No results');
  expect(screen.queryByRole('list', { name: /Sample listings/ })).toBeNull();
});

it('replaces earlier samples when a later test fails', async () => {
  const { row, user } = await open([source({})], [source({ status: 'error', statusNote: 'hasjob.co did not answer in time.', lastStatus: 'error', lastRunAt: now })]);
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { result: result({ count: 1, samples: [{ title: 'Python Intern', company: 'Initech', applyUrl: 'https://hasjob.co/initech/1' }] }) } });
  await user.click(screen.getByRole('button', { name: 'Test connection: Hasjob' }));
  await screen.findByRole('list', { name: /Sample listings/ });
  post.mockResolvedValueOnce({ data: { result: result({ status: 'error', error: 'hasjob.co did not answer in time.', errorCode: 'timeout' }) } });
  await user.click(await screen.findByRole('button', { name: 'Test connection: Hasjob' }));
  await screen.findByText('Hasjob: hasjob.co did not answer in time.');
  row('Hasjob').getByText('Connection error');
  expect(screen.queryByRole('list', { name: /Sample listings/ })).toBeNull();
});

it.each(['Test connection: Hasjob', 'Refresh sources'])('drops old samples when "%s" gets no answer at all', async (name) => {
  const { user } = await open([source({})]);
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { result: result({ count: 1, samples: [{ title: 'Python Intern', company: 'Initech', applyUrl: 'https://hasjob.co/initech/1' }] }) } });
  await user.click(screen.getByRole('button', { name: 'Test connection: Hasjob' }));
  await screen.findByRole('list', { name: /Sample listings/ });
  post.mockRejectedValueOnce(new Error('offline'));
  await waitFor(() => expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(false));
  await user.click(screen.getByRole('button', { name }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole('list', { name: /Sample listings/ })).toBeNull());
});

it('explains a restricted site as a policy check, never as a connection', async () => {
  const { row, user } = await open([restricted]);
  vi.spyOn(api, 'post').mockResolvedValue({ data: { result: result({ key: 'internshala', name: 'Internshala', status: 'terms_restricted', policyCheck: { decision: 'terms_restricted', url: 'https://internshala.com/terms', checkedOn: '2026-12-28', needed: 'Written permission from the site.' }, linkCheck: { total: 3, valid: 3, invalid: [] } }) } });
  expect(row('Internshala').queryByRole('button', { name: /Test connection/ })).toBeNull();
  await user.click(row('Internshala').getByRole('button', { name: 'Check access status: Internshala' }));
  await row('Internshala').findByText('Policy check only — no scrape request was sent');
  expect(row('Internshala').getByRole('link', { name: 'the site’s own rules' }).getAttribute('href')).toBe('https://internshala.com/terms');
  row('Internshala').getByText(/Written permission from the site/);
  await screen.findByText(/Internshala: Terms restricted\. Policy check only/); // the toast
  expect(screen.queryByText(/Internshala: (Connected|\d)/)).toBeNull();
  row('Internshala').getByRole('link', { name: /Search on site/ });
});

it('says what is missing when the scraping service is not set up', async () => {
  const { row } = await open([source({ runnable: false, configured: false, status: 'needs_key', lastStatus: 'ok', lastRunAt: now, statusNote: 'Not set up on this server yet (needs SCRAPLING_SERVICE_URL and SCRAPLING_SERVICE_TOKEN).' })]);
  row('Hasjob').getByText('Needs configuration');
  row('Hasjob').getByText(/needs SCRAPLING_SERVICE_URL/);
  expect(row('Hasjob').queryByText(/Connected/)).toBeNull(); // an earlier success says nothing about now
  expect(row('Hasjob').queryByRole('button')).toBeNull();
});

it('refresh sums up every source', async () => {
  const { get, user } = await open([source({}), restricted]);
  vi.spyOn(api, 'post').mockResolvedValue({ data: { results: [result({ count: 2 })], summary: { withListings: 5, empty: 1, failed: 2, needsConfiguration: 0, policyOnly: 11 } } });
  await user.click(screen.getByRole('button', { name: 'Refresh sources' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Refresh finished: 5 returned listings, 1 connected with no matching listings, 2 failed. Not tested: 11 because of site policy, 0 not set up on this server.'));
  expect(get).toHaveBeenCalledTimes(2); // the stored health is read again
});
