import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Save, Search, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Preferences as Prefs, SourceInfo } from '../lib/types';
import { COUNTRY_OPTIONS, CURRENCIES, ROLE_SUGGESTIONS, SKILL_SUGGESTIONS, formatDateTime, timeAgo } from '../lib/format';
import { SourceStatusBadge } from '../components/SourceStatus';
import { Badge, Button, Card, ChoiceChips, Disclosure, ErrorState, Field, Input, Notice, PageHeader, PageSkeleton, SectionTitle, Select, Skeleton, TagInput, Toggle } from '../components/ui';
import { useAuth } from '../hooks/useAuth';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STRIP = ['_id', 'user', 'createdAt', 'updatedAt', '__v'] as const;

/** The fields the API accepts, in a stable shape (also used to detect unsaved changes). */
function toBody(p: Prefs) {
  const { schedule, ...rest } = p;
  const body: Record<string, unknown> = {
    ...rest,
    startDate: p.startDate ? String(p.startDate).slice(0, 10) : '',
    schedule: { enabled: schedule.enabled, frequency: schedule.frequency, hour: schedule.hour, dayOfWeek: schedule.dayOfWeek },
  };
  for (const k of STRIP) delete body[k];
  return body;
}

export default function Preferences() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const q = useQuery({ queryKey: ['preferences'], queryFn: async () => (await api.get<{ preferences: Prefs }>('/preferences')).data.preferences });
  const sources = useQuery({ queryKey: ['sources'], queryFn: async () => (await api.get<{ sources: SourceInfo[] }>('/sources')).data.sources });
  const [p, setP] = useState<Prefs | null>(null);
  const [newCountry, setNewCountry] = useState('India');
  const [newCity, setNewCity] = useState('');

  useEffect(() => {
    if (q.data && !p) setP(structuredClone(q.data));
  }, [q.data, p]);
  const dirty = useMemo(() => Boolean(p && q.data && JSON.stringify(toBody(p)) !== JSON.stringify(toBody(q.data))), [p, q.data]);

  // Warn before leaving the page with unsaved changes (closing the tab or reloading).
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  const save = useMutation({
    mutationFn: async (andSearch: boolean) => {
      const r = await api.put<{ preferences: Prefs; rescored: { total: number } }>('/preferences', toBody(p!));
      return { ...r.data, andSearch };
    },
    onSuccess: (d) => {
      qc.setQueryData(['preferences'], d.preferences);
      setP(structuredClone(d.preferences));
      qc.invalidateQueries({ queryKey: ['matches'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['sources'] });
      refresh();
      toast.success(d.rescored.total ? `Preferences saved. ${d.rescored.total} match scores were updated.` : 'Preferences saved.');
      if (d.andSearch) nav('/search');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isError) return <ErrorState title="Could not load your preferences" error={q.error} onRetry={() => void q.refetch()} />;
  if (q.isLoading || !p) return <PageSkeleton rows={4} />;
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setP({ ...p, [k]: v });
  const stipendError = p.stipend.max > 0 && p.stipend.max < p.stipend.min ? 'The maximum must be greater than the minimum.' : '';
  const durationError = p.durationMonths.max > 0 && p.durationMonths.max < p.durationMonths.min ? 'The maximum must be greater than the minimum.' : '';
  const invalid = Boolean(stipendError || durationError);
  const advancedCount = [p.durationMonths.min || p.durationMonths.max, p.startDate, p.experienceLevels.length, p.internshipTypes.length].filter(Boolean).length;

  return (
    <div className="pb-24">
      <PageHeader
        title="Internship preferences"
        description="Tell us what you are looking for. These settings shape every search and every match score."
        actions={
          <>
            <Button variant="secondary" icon={<Save className="size-4" aria-hidden />} loading={save.isPending && !save.variables} disabled={invalid || !dirty} onClick={() => save.mutate(false)}>
              {dirty ? 'Save' : 'Saved'}
            </Button>
            <Button icon={<Search className="size-4" aria-hidden />} loading={save.isPending && !!save.variables} disabled={invalid || !p.roles.length} onClick={() => save.mutate(true)}>
              Save and search
            </Button>
          </>
        }
      />

      <div className="grid gap-6">
        <Card as="section" className="p-5">
          <SectionTitle title="1. Roles you want" description="Add as many as you like. Common variations of each title are searched too." />
          <TagInput label="Preferred roles" value={p.roles} onChange={(roles) => set('roles', roles)} suggestions={ROLE_SUGGESTIONS} placeholder="e.g. MERN Stack Developer Intern" max={20} />
          {!p.roles.length && <p className="mt-2 text-xs text-amber-700">Add at least one role to search (or rely on your CV skills).</p>}
        </Card>

        <Card as="section" className="p-5">
          <SectionTitle title="2. Stipend" description="Monthly amount. Listings in other currencies are converted with daily exchange rates before comparing." />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Minimum per month">
              <Input type="number" inputMode="numeric" min={0} value={p.stipend.min} onChange={(e) => set('stipend', { ...p.stipend, min: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
            <Field label="Maximum per month" hint="0 means no maximum." error={stipendError}>
              <Input type="number" inputMode="numeric" min={0} value={p.stipend.max} onChange={(e) => set('stipend', { ...p.stipend, max: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
            <Field label="Currency">
              <Select value={p.stipend.currency} onChange={(e) => set('stipend', { ...p.stipend, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <Toggle label="Paid internships only" checked={p.stipend.paidOnly} onChange={(v) => set('stipend', { ...p.stipend, paidOnly: v, includeUnpaid: v ? false : p.stipend.includeUnpaid })} />
            <Toggle label="Include unpaid" checked={p.stipend.includeUnpaid} onChange={(v) => set('stipend', { ...p.stipend, includeUnpaid: v, paidOnly: v ? false : p.stipend.paidOnly })} />
            <Toggle label="Include undisclosed stipend" description="Many good listings do not state one." checked={p.stipend.includeUndisclosed} onChange={(v) => set('stipend', { ...p.stipend, includeUndisclosed: v })} />
          </div>
        </Card>

        <Card as="section" className="p-5">
          <SectionTitle title="3. Where you want to work" description="Work mode for every role, and countries or cities for on-site and hybrid roles." />
          <Field label="Work mode">
            <ChoiceChips
              value={p.workModes}
              onChange={(v) => set('workModes', v)}
              options={[
                { value: 'remote', label: 'Fully remote' },
                { value: 'wfh', label: 'Work from home' },
                { value: 'hybrid', label: 'Hybrid' },
                { value: 'onsite', label: 'On-site' },
                { value: 'flexible', label: 'Flexible' },
              ]}
            />
          </Field>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Toggle label="Remote worldwide" description="Include remote roles open to applicants anywhere." checked={p.remoteWorldwide} onChange={(v) => set('remoteWorldwide', v)} />
            <Field label="Remote roles must accept applicants from">
              <Select value={p.remoteEligibility} onChange={(e) => set('remoteEligibility', e.target.value as Prefs['remoteEligibility'])}>
                <option value="india">My home country ({p.homeCountry || 'India'})</option>
                <option value="anywhere">Any location (I can relocate or work abroad)</option>
              </Select>
            </Field>
            <Field label="Home country" hint="Used to check remote eligibility and visas.">
              <Select value={p.homeCountry} onChange={(e) => set('homeCountry', e.target.value)}>
                {COUNTRY_OPTIONS.filter((c) => c !== 'Other European countries').map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
          </div>

          <div className="mt-6 border-t border-zinc-100 pt-5">
            <h3 className="label">Preferred locations</h3>
            <ul className="flex flex-wrap gap-2" aria-label="Selected locations">
              {p.locations.map((l, i) => (
                <li key={`${l.country}-${l.city}-${i}`} className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 py-1 pr-1 pl-2.5 text-sm">
                  {l.city ? `${l.city}, ` : ''}
                  {l.country}
                  <button type="button" aria-label={`Remove ${l.city ? `${l.city}, ` : ''}${l.country}`} className="cursor-pointer rounded p-0.5 text-zinc-500 hover:bg-zinc-200" onClick={() => set('locations', p.locations.filter((_, j) => j !== i))}>
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
              {!p.locations.length && <li className="text-sm text-zinc-500">No locations yet: on-site roles anywhere are considered.</li>}
            </ul>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <label className="sr-only" htmlFor="new-country">Country</label>
              <Select id="new-country" value={newCountry} onChange={(e) => setNewCountry(e.target.value)} className="sm:max-w-64">
                {COUNTRY_OPTIONS.map((c) => <option key={c}>{c}</option>)}
              </Select>
              <label className="sr-only" htmlFor="new-city">City (optional)</label>
              <Input id="new-city" placeholder="City (optional)" value={newCity} maxLength={80} onChange={(e) => setNewCity(e.target.value)} className="sm:max-w-56" />
              <Button
                variant="secondary"
                icon={<Plus className="size-4" aria-hidden />}
                disabled={p.locations.length >= 30}
                onClick={() => {
                  if (p.locations.some((l) => l.country === newCountry && l.city.toLowerCase() === newCity.trim().toLowerCase())) return;
                  set('locations', [...p.locations, { country: newCountry, city: newCity.trim() }]);
                  setNewCity('');
                }}
              >
                Add location
              </Button>
            </div>
          </div>
        </Card>

        <Disclosure title="Duration, start date and level" description="Internship length, when you can start, experience level and type." badge={advancedCount ? <Badge tone="brand">{advancedCount} set</Badge> : undefined}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Duration (months)" hint="0 means any." error={durationError}>
              <div className="flex items-center gap-2">
                <Input type="number" min={0} max={36} value={p.durationMonths.min} onChange={(e) => set('durationMonths', { ...p.durationMonths, min: Math.min(36, Math.max(0, Number(e.target.value) || 0)) })} aria-label="Minimum months" />
                <span className="text-zinc-400" aria-hidden>to</span>
                <Input type="number" min={0} max={36} value={p.durationMonths.max} onChange={(e) => set('durationMonths', { ...p.durationMonths, max: Math.min(36, Math.max(0, Number(e.target.value) || 0)) })} aria-label="Maximum months" />
              </div>
            </Field>
            <Field label="Earliest start date">
              <Input type="date" value={p.startDate ? String(p.startDate).slice(0, 10) : ''} onChange={(e) => set('startDate', e.target.value)} />
            </Field>
            <Field label="Posted within">
              <Select value={p.datePostedWithinDays} onChange={(e) => set('datePostedWithinDays', Number(e.target.value))}>
                <option value={7}>Last 7 days</option>
                <option value={14}>Last 14 days</option>
                <option value={30}>Last 30 days</option>
                <option value={60}>Last 60 days</option>
                <option value={0}>Any time</option>
              </Select>
            </Field>
            <Field label="Experience level" className="sm:col-span-2 lg:col-span-3">
              <ChoiceChips value={p.experienceLevels} onChange={(v) => set('experienceLevels', v)} options={[{ value: 'internship', label: 'Internship' }, { value: 'entry', label: 'Entry level / fresher' }, { value: 'junior', label: 'Junior' }, { value: 'mid', label: 'Mid level' }]} />
            </Field>
            <Field label="Internship type" className="sm:col-span-2 lg:col-span-3">
              <ChoiceChips value={p.internshipTypes} onChange={(v) => set('internshipTypes', v)} options={[{ value: 'internship', label: 'Internship' }, { value: 'part-time', label: 'Part-time' }, { value: 'full-time', label: 'Full-time' }, { value: 'contract', label: 'Contract' }, { value: 'apprenticeship', label: 'Apprenticeship' }]} />
            </Field>
          </div>
        </Disclosure>

        <Disclosure title="Skills and keywords" description="Must-have skills, and words that rule a listing out." badge={p.requiredSkills.length + p.excludedKeywords.length ? <Badge tone="brand">{p.requiredSkills.length + p.excludedKeywords.length} set</Badge> : undefined}>
          <div className="grid gap-5">
            <Field label="Required skills" hint="Roles that mention none of these are flagged.">
              <TagInput label="Required skills" value={p.requiredSkills} onChange={(v) => set('requiredSkills', v)} suggestions={SKILL_SUGGESTIONS.slice(0, 8)} placeholder="e.g. React" />
            </Field>
            <Field label="Excluded keywords" hint="Listings containing these words are left out of relevant results.">
              <TagInput label="Excluded keywords" value={p.excludedKeywords} onChange={(v) => set('excludedKeywords', v)} suggestions={['sales', 'unpaid', 'commission', 'senior']} placeholder="e.g. sales" />
            </Field>
          </div>
        </Disclosure>

        <Disclosure title="Visa and work authorisation" description="So roles abroad that you cannot take are flagged." badge={p.needsVisaSponsorship ? <Badge tone="amber">Needs sponsorship</Badge> : undefined}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Toggle label="I need visa sponsorship to work abroad" description="Roles abroad whose employer says it does not sponsor visas are flagged." checked={p.needsVisaSponsorship} onChange={(v) => set('needsVisaSponsorship', v)} />
            <Field label="Work authorisation notes" hint="For your own reference, e.g. 'Indian citizen, no EU permit'.">
              <Input value={p.workAuthorization} maxLength={300} onChange={(e) => set('workAuthorization', e.target.value)} />
            </Field>
          </div>
        </Disclosure>

        <Disclosure title="Sources to search" description={p.sources.length ? `${p.sources.length} selected: only these are searched.` : 'None selected, so every available source is searched.'}>
          {sources.isLoading ? (
            <Skeleton className="h-20" />
          ) : sources.isError ? (
            <ErrorState compact title="Could not load the sources" error={sources.error} onRetry={() => void sources.refetch()} />
          ) : (
            <>
              <div className="mb-3 flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => set('sources', (sources.data ?? []).filter((s) => s.status !== 'needs_key' || s.externalLinks.length > 0).map((s) => s.key))}>
                  Select all available
                </Button>
                <Button size="sm" variant="ghost" disabled={!p.sources.length} onClick={() => set('sources', [])}>
                  Clear (search everything)
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {sources.data?.map((s) => {
                  const on = p.sources.includes(s.key);
                  const locked = s.status === 'needs_key' && !s.externalLinks.length;
                  return (
                    <label key={s.key} className={`flex items-start gap-2.5 rounded-lg border p-3 ${locked ? 'cursor-not-allowed border-zinc-200 bg-zinc-50/80' : on ? 'cursor-pointer border-brand-300 bg-brand-50/40' : 'cursor-pointer border-zinc-200 hover:bg-zinc-50'}`}>
                      <input type="checkbox" className="mt-0.5" disabled={locked} checked={on && !locked} onChange={() => set('sources', on ? p.sources.filter((k) => k !== s.key) : [...p.sources, s.key])} />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-zinc-800">
                          {s.name}
                          <SourceStatusBadge status={s.status} />
                        </span>
                        <span className="mt-0.5 block text-xs text-zinc-500">{s.regions.join(', ')} · {s.method}</span>
                        {s.status === 'needs_key' && s.externalLinks.length > 0 ? (
                          <span className="mt-1 block text-xs text-amber-800">Adds search links. Listings arrive once {s.missingCredentials.join(' or ')} is configured.</span>
                        ) : s.status === 'needs_key' ? (
                          <span className="mt-1 block text-xs text-amber-800">Not available: needs {s.missingCredentials.join(' and ')} on the server.</span>
                        ) : s.status === 'external' ? (
                          <span className="mt-1 block text-xs text-zinc-500">Adds search links after each search. Listings are not imported.</span>
                        ) : s.status === 'error' || s.status === 'unavailable' ? (
                          <span className="mt-1 block text-xs text-red-700">{s.lastError ?? s.statusNote}</span>
                        ) : (
                          <span className="mt-1 block text-xs text-zinc-500">{s.lastResultsAt ? `Last returned listings ${timeAgo(s.lastResultsAt)}` : 'Not checked yet'}</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-zinc-500">
                <span className="font-medium text-zinc-700">External search</span> sites do not allow automated access, so they only add prepared search links. <Link to="/sources" className="link">Check source health</Link>
              </p>
            </>
          )}
        </Disclosure>

        <Disclosure title="Scheduled searches and alerts" description="Search automatically and get notified about strong new matches." badge={p.schedule.enabled ? <Badge tone="green">On · {p.schedule.frequency}</Badge> : undefined} defaultOpen={p.schedule.enabled}>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <Toggle label="Run searches automatically" checked={p.schedule.enabled} onChange={(v) => set('schedule', { ...p.schedule, enabled: v })} />
              {p.schedule.enabled && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="How often">
                    <Select value={p.schedule.frequency} onChange={(e) => set('schedule', { ...p.schedule, frequency: e.target.value as 'daily' | 'weekly' })}>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                    </Select>
                  </Field>
                  {p.schedule.frequency === 'weekly' && (
                    <Field label="Day">
                      <Select value={p.schedule.dayOfWeek} onChange={(e) => set('schedule', { ...p.schedule, dayOfWeek: Number(e.target.value) })}>
                        {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                      </Select>
                    </Field>
                  )}
                  <Field label="From (UTC)">
                    <Select value={p.schedule.hour} onChange={(e) => set('schedule', { ...p.schedule, hour: Number(e.target.value) })}>
                      {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
                    </Select>
                  </Field>
                </div>
              )}
              {p.schedule.enabled && (
                <Notice tone="info">
                  Times are in UTC. On the hosted app, due searches run once a day at about 06:00 UTC, so a search becomes due at your chosen time and runs at the next daily run.
                </Notice>
              )}
              {q.data?.schedule.enabled && q.data.schedule.nextRunAt && <p className="text-xs text-zinc-500">Next due: {formatDateTime(q.data.schedule.nextRunAt)}</p>}
            </div>
            <div className="space-y-4">
              <Toggle label="Notify me about strong new matches" description="In the app, and by email if you turned email on in Settings." checked={p.alerts.enabled} onChange={(v) => set('alerts', { ...p.alerts, enabled: v })} />
              {p.alerts.enabled && (
                <Field label={`Only when the match is at least ${p.alerts.minScore}%`}>
                  <input type="range" min={40} max={95} step={5} value={p.alerts.minScore} onChange={(e) => set('alerts', { ...p.alerts, minScore: Number(e.target.value) })} className="w-full" aria-label="Minimum match for alerts" aria-valuetext={`${p.alerts.minScore}%`} />
                </Field>
              )}
            </div>
          </div>
        </Disclosure>
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur lg:left-60" role="region" aria-label="Unsaved changes">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <p className="text-sm text-zinc-600">You have unsaved changes.</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setP(structuredClone(q.data!))}>Discard</Button>
              <Button loading={save.isPending && !save.variables} disabled={invalid} onClick={() => save.mutate(false)}>Save changes</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
