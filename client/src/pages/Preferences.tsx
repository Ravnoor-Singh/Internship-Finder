import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Save, Search, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Preferences as Prefs, SourceInfo } from '../lib/types';
import { COUNTRY_OPTIONS, CURRENCIES, ROLE_SUGGESTIONS, SKILL_SUGGESTIONS, formatDateTime, timeAgo } from '../lib/format';
import { SourceStatusBadge } from '../components/SourceStatus';
import { Button, Card, ChoiceChips, Field, Input, PageHeader, SectionTitle, Select, Skeleton, TagInput, Toggle } from '../components/ui';
import { useAuth } from '../hooks/useAuth';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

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

  const save = useMutation({
    mutationFn: async (andSearch: boolean) => {
      const { schedule, ...rest } = p!;
      const body = {
        ...rest,
        startDate: p!.startDate ? String(p!.startDate).slice(0, 10) : '',
        schedule: { enabled: schedule.enabled, frequency: schedule.frequency, hour: schedule.hour, dayOfWeek: schedule.dayOfWeek },
      };
      for (const k of ['_id', 'user', 'createdAt', 'updatedAt', '__v'] as const) delete (body as Record<string, unknown>)[k];
      const r = await api.put<{ preferences: Prefs; rescored: { total: number } }>('/preferences', body);
      return { ...r.data, andSearch };
    },
    onSuccess: (d) => {
      qc.setQueryData(['preferences'], d.preferences);
      setP(structuredClone(d.preferences));
      qc.invalidateQueries({ queryKey: ['matches'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['sources'] });
      refresh();
      toast.success(d.rescored.total ? `Preferences saved. ${d.rescored.total} matches re-scored.` : 'Preferences saved.');
      if (d.andSearch) nav('/search');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading || !p) return <Skeleton className="h-[600px] w-full" />;
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setP({ ...p, [k]: v });
  const stipendError = p.stipend.max > 0 && p.stipend.max < p.stipend.min ? 'Maximum must be greater than the minimum.' : '';

  return (
    <div className="pb-8">
      <PageHeader
        title="Internship preferences"
        description="Tell us what you are looking for. These settings shape every search and every match score."
        actions={
          <>
            <Button variant="secondary" icon={<Save className="size-4" />} loading={save.isPending && !save.variables} disabled={!!stipendError} onClick={() => save.mutate(false)}>
              Save
            </Button>
            <Button icon={<Search className="size-4" />} loading={save.isPending && !!save.variables} disabled={!!stipendError || !p.roles.length} onClick={() => save.mutate(true)}>
              Save and search
            </Button>
          </>
        }
      />

      <div className="grid gap-6">
        <Card className="p-5">
          <SectionTitle title="Preferred job roles" description="Add as many as you like. We also search common variations of each title." />
          <TagInput value={p.roles} onChange={(roles) => set('roles', roles)} suggestions={ROLE_SUGGESTIONS} placeholder="e.g. MERN Stack Developer Intern" max={20} />
        </Card>

        <Card className="p-5">
          <SectionTitle title="Stipend" description="Monthly amount. Listings in other currencies are converted with daily exchange rates before comparing." />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Minimum per month">
              <Input type="number" min={0} value={p.stipend.min} onChange={(e) => set('stipend', { ...p.stipend, min: Number(e.target.value) || 0 })} />
            </Field>
            <Field label="Maximum per month" hint="0 means no maximum." error={stipendError}>
              <Input type="number" min={0} value={p.stipend.max} onChange={(e) => set('stipend', { ...p.stipend, max: Number(e.target.value) || 0 })} />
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
            <Toggle label="Include undisclosed stipend" checked={p.stipend.includeUndisclosed} onChange={(v) => set('stipend', { ...p.stipend, includeUndisclosed: v })} />
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Work mode" />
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
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Toggle label="Remote Worldwide" description="Include remote roles open to applicants anywhere." checked={p.remoteWorldwide} onChange={(v) => set('remoteWorldwide', v)} />
            <Field label="Remote roles must accept applicants from">
              <Select value={p.remoteEligibility} onChange={(e) => set('remoteEligibility', e.target.value as Prefs['remoteEligibility'])}>
                <option value="india">My home country only ({p.homeCountry || 'India'})</option>
                <option value="anywhere">Any location (I can relocate or work abroad)</option>
              </Select>
            </Field>
            <Field label="Home country" hint="Used to check remote eligibility and visas.">
              <Select value={p.homeCountry} onChange={(e) => set('homeCountry', e.target.value)}>
                {COUNTRY_OPTIONS.filter((c) => c !== 'Other European countries').map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Preferred locations" description="For on-site and hybrid roles. Add countries, and cities if you like." />
          <div className="flex flex-wrap gap-2">
            {p.locations.map((l, i) => (
              <span key={`${l.country}-${l.city}-${i}`} className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 py-1 pr-1 pl-2.5 text-sm">
                {l.city ? `${l.city}, ` : ''}
                {l.country}
                <button aria-label="Remove location" className="cursor-pointer rounded p-0.5 text-zinc-500 hover:bg-zinc-200" onClick={() => set('locations', p.locations.filter((_, j) => j !== i))}>
                  <Trash2 className="size-3.5" />
                </button>
              </span>
            ))}
            {!p.locations.length && <p className="text-sm text-zinc-500">No locations yet.</p>}
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Select value={newCountry} onChange={(e) => setNewCountry(e.target.value)} className="sm:max-w-64">
              {COUNTRY_OPTIONS.map((c) => <option key={c}>{c}</option>)}
            </Select>
            <Input placeholder="City (optional)" value={newCity} onChange={(e) => setNewCity(e.target.value)} className="sm:max-w-56" />
            <Button
              variant="secondary"
              icon={<Plus className="size-4" />}
              onClick={() => {
                if (p.locations.some((l) => l.country === newCountry && l.city.toLowerCase() === newCity.trim().toLowerCase())) return;
                set('locations', [...p.locations, { country: newCountry, city: newCity.trim() }]);
                setNewCity('');
              }}
            >
              Add location
            </Button>
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="More preferences" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Duration (months)" hint="0 means any.">
              <div className="flex items-center gap-2">
                <Input type="number" min={0} max={36} value={p.durationMonths.min} onChange={(e) => set('durationMonths', { ...p.durationMonths, min: Number(e.target.value) || 0 })} aria-label="Minimum months" />
                <span className="text-zinc-400">to</span>
                <Input type="number" min={0} max={36} value={p.durationMonths.max} onChange={(e) => set('durationMonths', { ...p.durationMonths, max: Number(e.target.value) || 0 })} aria-label="Maximum months" />
              </div>
            </Field>
            <Field label="Preferred start date">
              <Input type="date" value={p.startDate ? String(p.startDate).slice(0, 10) : ''} onChange={(e) => set('startDate', e.target.value)} />
            </Field>
            <Field label="Date posted">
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
            <Field label="Required skills" hint="Roles that mention none of these are flagged." className="sm:col-span-2 lg:col-span-3">
              <TagInput value={p.requiredSkills} onChange={(v) => set('requiredSkills', v)} suggestions={SKILL_SUGGESTIONS.slice(0, 8)} placeholder="e.g. React" />
            </Field>
            <Field label="Excluded keywords" hint="Listings containing these words are hidden from relevant results." className="sm:col-span-2 lg:col-span-3">
              <TagInput value={p.excludedKeywords} onChange={(v) => set('excludedKeywords', v)} suggestions={['sales', 'unpaid', 'commission', 'senior']} placeholder="e.g. sales" />
            </Field>
            <Field label="Work authorisation" hint="For your notes, e.g. 'Indian citizen, no EU work permit'." className="sm:col-span-2">
              <Input value={p.workAuthorization} maxLength={300} onChange={(e) => set('workAuthorization', e.target.value)} />
            </Field>
            <div className="flex items-end">
              <Toggle label="I need visa sponsorship abroad" checked={p.needsVisaSponsorship} onChange={(v) => set('needsVisaSponsorship', v)} />
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="Sources to search"
            description={
              p.sources.length
                ? `${p.sources.length} selected. Only these are searched.`
                : 'None selected, so every available source is searched.'
            }
            right={
              sources.data && (
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => set('sources', sources.data!.filter((s) => s.status !== 'needs_key' || s.externalLinks.length > 0).map((s) => s.key))}
                  >
                    Select all available
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={!p.sources.length} onClick={() => set('sources', [])}>
                    Clear
                  </Button>
                </div>
              )
            }
          />
          {sources.isLoading ? (
            <Skeleton className="h-20" />
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {sources.data?.map((s) => {
                  const on = p.sources.includes(s.key);
                  const locked = s.status === 'needs_key' && !s.externalLinks.length;
                  return (
                    <label
                      key={s.key}
                      className={`flex items-start gap-2.5 rounded-lg border p-3 ${locked ? 'cursor-not-allowed border-zinc-200 bg-zinc-50/80' : 'cursor-pointer border-zinc-200 hover:bg-zinc-50'}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-brand-600"
                        disabled={locked}
                        checked={on && !locked}
                        onChange={() => set('sources', on ? p.sources.filter((k) => k !== s.key) : [...p.sources, s.key])}
                      />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-zinc-800">
                          {s.name}
                          <SourceStatusBadge status={s.status} />
                        </span>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          {s.regions.join(', ')} · {s.method}
                        </span>
                        {s.status === 'needs_key' && s.externalLinks.length > 0 ? (
                          <span className="mt-1 block text-xs text-amber-700">Adds search links. Listings come into your results once {s.missingCredentials.join(' or ')} is set.</span>
                        ) : s.status === 'needs_key' ? (
                          <span className="mt-1 block text-xs text-amber-700">Needs {s.missingCredentials.join(' and ')} in server/.env.</span>
                        ) : s.status === 'external' ? (
                          <span className="mt-1 block text-xs text-zinc-500">Adds search links after each search. Listings are not imported.</span>
                        ) : s.status === 'error' || s.status === 'unavailable' ? (
                          <span className="mt-1 block text-xs text-red-600">{s.lastError ?? s.statusNote}</span>
                        ) : (
                          <span className="mt-1 block text-xs text-zinc-500">
                            {s.lastResultsAt ? `Last returned listings ${timeAgo(s.lastResultsAt)}` : 'Not verified yet'}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-zinc-500">
                <span className="font-medium text-zinc-700">External search</span> sites do not allow automated access, so they only add ready-made search links to your results.{' '}
                <Link to="/sources" className="font-medium text-brand-700 hover:underline">Check source health</Link>
              </p>
            </>
          )}
        </Card>

        <Card className="p-5">
          <SectionTitle title="Scheduled searches and alerts" description="Run searches automatically and get notified about strong new matches." />
          <div className="grid gap-5 lg:grid-cols-2">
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
                  <Field label="Time">
                    <Select value={p.schedule.hour} onChange={(e) => set('schedule', { ...p.schedule, hour: Number(e.target.value) })}>
                      {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
                    </Select>
                  </Field>
                </div>
              )}
              {q.data?.schedule.enabled && q.data.schedule.nextRunAt && <p className="text-xs text-zinc-500">Next run: {formatDateTime(q.data.schedule.nextRunAt)} (server time)</p>}
            </div>
            <div className="space-y-4">
              <Toggle label="Alert me about new matching internships" checked={p.alerts.enabled} onChange={(v) => set('alerts', { ...p.alerts, enabled: v })} />
              {p.alerts.enabled && (
                <Field label={`Only when the match is at least ${p.alerts.minScore}%`}>
                  <input type="range" min={40} max={95} step={5} value={p.alerts.minScore} onChange={(e) => set('alerts', { ...p.alerts, minScore: Number(e.target.value) })} className="w-full accent-brand-600" />
                </Field>
              )}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
