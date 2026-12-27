import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Link2, Wand2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { CURRENCIES } from '../lib/format';
import type { Stipend } from '../lib/types';
import { Button, Card, Field, Input, PageHeader, SectionTitle, Select, Textarea, Toggle } from '../components/ui';

interface Preview {
  title: string;
  company: string;
  description?: string;
  location?: string;
  workMode?: string;
  employmentType?: string;
  duration?: string;
  stipend?: Stipend;
  postedAt?: string;
  deadline?: string;
  applyUrl: string;
  extractedFrom: 'json-ld' | 'meta';
}

const empty = { url: '', title: '', company: '', description: '', location: '', workMode: 'unknown', employmentType: 'internship', stipendMin: '', stipendMax: '', stipendCurrency: 'INR', stipendPeriod: 'month', unpaid: false, duration: '', postedAt: '', deadline: '', save: true };

export default function ImportJob() {
  const nav = useNavigate();
  const [f, setF] = useState(empty);
  const [note, setNote] = useState('');
  const set = (patch: Partial<typeof empty>) => setF({ ...f, ...patch });

  const preview = useMutation({
    mutationFn: async () => (await api.post<{ preview: Preview }>('/jobs/import/preview', { url: f.url })).data.preview,
    onSuccess: (p) => {
      setF({
        ...f,
        url: p.applyUrl || f.url,
        title: p.title || f.title,
        company: p.company || f.company,
        description: p.description || f.description,
        location: p.location || f.location,
        workMode: p.workMode || 'unknown',
        employmentType: p.employmentType && p.employmentType !== 'unknown' ? p.employmentType : f.employmentType,
        duration: p.duration || f.duration,
        stipendMin: p.stipend?.min ? String(p.stipend.min) : f.stipendMin,
        stipendMax: p.stipend?.max ? String(p.stipend.max) : f.stipendMax,
        stipendCurrency: p.stipend?.currency && CURRENCIES.includes(p.stipend.currency) ? p.stipend.currency : f.stipendCurrency,
        stipendPeriod: p.stipend?.period && p.stipend.period !== 'unknown' ? p.stipend.period : f.stipendPeriod,
        postedAt: p.postedAt ? p.postedAt.slice(0, 10) : f.postedAt,
        deadline: p.deadline ? p.deadline.slice(0, 10) : f.deadline,
      });
      setNote(p.extractedFrom === 'json-ld' ? 'Details read from the page’s structured job data. Please check them.' : 'Only basic page details were found. Please fill in the rest.');
    },
    onError: (e) => setNote(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: async () =>
      (
        await api.post<{ jobId: string }>('/jobs/import', {
          ...f,
          stipendMin: f.stipendMin ? Number(f.stipendMin) : undefined,
          stipendMax: f.stipendMax ? Number(f.stipendMax) : undefined,
          stipendCurrency: f.stipendMin || f.stipendMax ? f.stipendCurrency : undefined,
        })
      ).data,
    onSuccess: (d) => {
      toast.success('Internship added and scored');
      nav(`/jobs/${d.jobId}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div>
      <PageHeader title="Import a job" description="Found an internship on Internshala, LinkedIn, Wellfound or anywhere else? Paste its link to score it and track it with everything else. Imported jobs are private to you." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-5">
            <SectionTitle title="1. Paste the link" description="We read the page once, only if the site allows it. LinkedIn, Internshala and similar sites do not, and pages behind a login cannot be read: just type the details." />
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Link2 className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
                <Input className="pl-9" type="url" inputMode="url" aria-label="Job listing link" placeholder="https://…" value={f.url} onChange={(e) => set({ url: e.target.value })} />
              </div>
              <Button variant="secondary" icon={<Wand2 className="size-4" />} loading={preview.isPending} disabled={!/^https?:\/\/.+/.test(f.url)} onClick={() => preview.mutate()}>
                Fetch details
              </Button>
            </div>
            {note && (
              <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-[13px] ${preview.isError ? 'border border-amber-200 bg-amber-50 text-amber-900' : 'bg-zinc-50 text-zinc-700'}`}>
                {note}
              </p>
            )}
          </Card>

          <Card className="p-5">
            <SectionTitle title="2. Check the details" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Job title *"><Input value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
              <Field label="Company *"><Input value={f.company} onChange={(e) => set({ company: e.target.value })} /></Field>
              <Field label="Location"><Input value={f.location} placeholder="e.g. Bengaluru, India" onChange={(e) => set({ location: e.target.value })} /></Field>
              <Field label="Work mode">
                <Select value={f.workMode} onChange={(e) => set({ workMode: e.target.value })}>
                  <option value="unknown">Not stated</option>
                  <option value="remote">Remote</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="onsite">On-site</option>
                </Select>
              </Field>
              <Field label="Type">
                <Select value={f.employmentType} onChange={(e) => set({ employmentType: e.target.value })}>
                  <option value="internship">Internship</option>
                  <option value="full-time">Full-time</option>
                  <option value="part-time">Part-time</option>
                  <option value="contract">Contract</option>
                </Select>
              </Field>
              <Field label="Duration"><Input value={f.duration} placeholder="e.g. 6 months" onChange={(e) => set({ duration: e.target.value })} /></Field>
              <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                <Field label="Stipend min"><Input type="number" min={0} value={f.stipendMin} disabled={f.unpaid} onChange={(e) => set({ stipendMin: e.target.value })} /></Field>
                <Field label="Stipend max"><Input type="number" min={0} value={f.stipendMax} disabled={f.unpaid} onChange={(e) => set({ stipendMax: e.target.value })} /></Field>
                <Field label="Currency / period">
                  <div className="flex gap-1">
                    <Select value={f.stipendCurrency} disabled={f.unpaid} onChange={(e) => set({ stipendCurrency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select>
                    <Select value={f.stipendPeriod} disabled={f.unpaid} onChange={(e) => set({ stipendPeriod: e.target.value })}>
                      <option value="month">/mo</option>
                      <option value="year">/yr</option>
                      <option value="week">/wk</option>
                      <option value="hour">/hr</option>
                    </Select>
                  </div>
                </Field>
              </div>
              <Toggle label="Unpaid" checked={f.unpaid} onChange={(v) => set({ unpaid: v })} />
              <div />
              <Field label="Posted on"><Input type="date" value={f.postedAt} onChange={(e) => set({ postedAt: e.target.value })} /></Field>
              <Field label="Deadline"><Input type="date" value={f.deadline} onChange={(e) => set({ deadline: e.target.value })} /></Field>
              <Field label="Description" className="sm:col-span-2"><Textarea rows={6} value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="Paste the job description so we can match skills." /></Field>
            </div>
          </Card>
        </div>
        <div>
          <Card className="sticky top-20 p-5">
            <h3 className="text-sm font-semibold text-zinc-900">3. Add to my dashboard</h3>
            <p className="mt-1 text-[13px] text-zinc-500">We score it against your CV and preferences right away.</p>
            <div className="mt-4"><Toggle label="Also save to shortlist" checked={f.save} onChange={(v) => set({ save: v })} /></div>
            <Button className="mt-4 w-full" loading={save.isPending} disabled={!f.title.trim() || !f.company.trim() || !/^https?:\/\/.+/.test(f.url)} onClick={() => save.mutate()}>
              Add internship
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
