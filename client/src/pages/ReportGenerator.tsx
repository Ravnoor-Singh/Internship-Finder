import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Eye, FileDown, FileSpreadsheet, FileText } from 'lucide-react';
import { api, downloadFile, errorMessage, openPdf } from '../lib/api';
import type { Report } from '../lib/types';
import { Button, Card, ChoiceChips, Field, LinkButton, Notice, PageHeader, SectionTitle } from '../components/ui';

interface Facets {
  countries: { value: string; count: number }[];
  sources: { value: string; label: string; count: number }[];
  roles: { value: string; count: number }[];
}

export default function ReportGenerator() {
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const [scope, setScope] = useState<'all' | 'shortlisted' | 'relevant'>((params.get('scope') as 'shortlisted') ?? 'relevant');
  const [minScore, setMinScore] = useState(0);
  const [roles, setRoles] = useState<string[]>([]);
  const [countries, setCountries] = useState<string[]>([]);
  const [workModes, setWorkModes] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [last, setLast] = useState<Report | null>(null);
  const facets = useQuery({ queryKey: ['matches', 'facets'], queryFn: async () => (await api.get<Facets>('/matches/facets')).data });

  const gen = useMutation({
    mutationFn: async (format: 'pdf' | 'csv') =>
      (await api.post<{ report: Report }>('/reports', { format, scope, minScore: minScore || undefined, roles, countries, workModes, sources }, { timeout: 120000 })).data.report,
    onSuccess: (r) => {
      setLast(r);
      qc.invalidateQueries({ queryKey: ['reports'] });
      toast.success(`${r.filename} is ready (${r.jobCount} internships)`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div>
      <PageHeader title="Internship report" description="Build a professional PDF of your internships with clickable application links." actions={<LinkButton to="/reports/history" variant="secondary">Previous reports</LinkButton>} />
      {facets.isError && (
        <Notice className="mb-6" tone="warning" title="Filter options could not be loaded">
          You can still generate a report; only the role, country and source filters are unavailable.
        </Notice>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-5">
            <SectionTitle title="Which internships?" />
            <div className="grid gap-2 sm:grid-cols-3">
              {([
                ['relevant', 'Relevant matches', 'Eligible roles above the relevance score'],
                ['all', 'All discovered', 'Every listing, excluding ones you hid'],
                ['shortlisted', 'Shortlisted only', 'Just your saved internships'],
              ] as const).map(([v, t, d]) => (
                <label key={v} className={`cursor-pointer rounded-lg border p-3 ${scope === v ? 'border-brand-600 bg-brand-50/60 ring-1 ring-brand-600' : 'border-zinc-200 hover:bg-zinc-50'}`}>
                  <input type="radio" name="scope" className="sr-only" checked={scope === v} onChange={() => setScope(v)} />
                  <span className="block text-sm font-medium text-zinc-900">{t}</span>
                  <span className="block text-xs text-zinc-500">{d}</span>
                </label>
              ))}
            </div>
            <Field label={`Only internships with a match of at least ${minScore}%`} className="mt-5">
              <input type="range" min={0} max={95} step={5} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} className="w-full" aria-label="Minimum match" aria-valuetext={`${minScore}%`} />
            </Field>
          </Card>

          <Card className="p-5">
            <SectionTitle title="Narrow it down (optional)" description="Leave empty to include everything." />
            <div className="space-y-5">
              {!!facets.data?.roles.length && <Field label="Job roles"><ChoiceChips value={roles} onChange={setRoles} options={facets.data.roles.map((r) => ({ value: r.value, label: r.value }))} /></Field>}
              <Field label="Work modes"><ChoiceChips value={workModes} onChange={setWorkModes} options={[{ value: 'remote', label: 'Remote' }, { value: 'hybrid', label: 'Hybrid' }, { value: 'onsite', label: 'On-site' }, { value: 'unknown', label: 'Not stated' }]} /></Field>
              {!!facets.data?.countries.length && <Field label="Countries"><ChoiceChips value={countries} onChange={setCountries} options={[{ value: 'Remote Worldwide', label: 'Remote worldwide' }, ...facets.data.countries.slice(0, 20).map((c) => ({ value: c.value, label: c.value }))]} /></Field>}
              {!!facets.data?.sources.length && <Field label="Source platforms"><ChoiceChips value={sources} onChange={setSources} options={facets.data.sources.map((s) => ({ value: s.value, label: s.label }))} /></Field>}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="mb-4 flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><FileText className="size-5" /></div>
            <h3 className="text-sm font-semibold text-zinc-900">What is inside</h3>
            <ul className="mt-2 space-y-1 text-[13px] text-zinc-600">
              <li>• Cover page with your roles, stipend, work mode and locations</li>
              <li>• One card per internship: match %, stipend, location, duration</li>
              <li>• Required, matching and missing skills</li>
              <li>• Description summary, posting date and deadline</li>
              <li>• Clickable original application link and link status</li>
              <li>• Page numbers and clean page breaks</li>
            </ul>
            <Button size="lg" className="mt-5 w-full" icon={<FileDown className="size-4" />} loading={gen.isPending && gen.variables === 'pdf'} onClick={() => gen.mutate('pdf')}>
              Generate internship report PDF
            </Button>
            <Button variant="secondary" className="mt-2 w-full" icon={<FileSpreadsheet className="size-4" />} loading={gen.isPending && gen.variables === 'csv'} onClick={() => gen.mutate('csv')}>
              Export as CSV
            </Button>
          </Card>
          {last && (
            <Card className="animate-fade-in border-emerald-200 p-5">
              <p className="text-sm font-semibold text-zinc-900">{last.filename}</p>
              <p className="text-xs text-zinc-500">{last.jobCount} internships</p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => downloadFile(`/reports/${last._id}/download`, last.filename).catch((e) => toast.error(errorMessage(e)))}>Download</Button>
                {last.format === 'pdf' && <Button size="sm" variant="secondary" icon={<Eye className="size-3.5" />} onClick={() => openPdf(`/reports/${last._id}/download?inline=1`).catch((e) => toast.error(errorMessage(e)))}>Open</Button>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
