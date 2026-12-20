import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { GraduationCap, Plus, RefreshCw, Save, Sparkles, Trash2, Wrench, BriefcaseBusiness, Award, FolderGit2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { Resume, ResumeAnalysis } from '../lib/types';
import { SKILL_SUGGESTIONS } from '../lib/format';
import { Button, Card, EmptyState, ErrorState, Field, Input, LinkButton, Notice, PageHeader, PageSkeleton, SectionTitle, TagInput, Textarea } from '../components/ui';

export default function CvAnalysis() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['resume'], queryFn: async () => (await api.get<{ resume: Resume | null; aiAvailable: boolean }>('/resume')).data });
  const [a, setA] = useState<ResumeAnalysis | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (q.data?.resume && !dirty) setA(structuredClone(q.data.resume.analysis));
  }, [q.data, dirty]);

  const save = useMutation({
    mutationFn: async () => (await api.put<{ resume: Resume; rescored: { total: number } }>('/resume/analysis', a)).data,
    onSuccess: (d) => {
      qc.setQueryData(['resume'], (old: object | undefined) => ({ ...old, resume: d.resume }));
      qc.invalidateQueries({ queryKey: ['matches'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setDirty(false);
      toast.success(d.rescored.total ? `Saved. ${d.rescored.total} match scores were updated.` : 'Saved.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reanalyze = useMutation({
    mutationFn: async () => (await api.post<{ resume: Resume }>('/resume/reanalyze')).data,
    onSuccess: (d) => {
      qc.setQueryData(['resume'], (old: object | undefined) => ({ ...old, resume: d.resume }));
      setDirty(false);
      setA(structuredClone(d.resume.analysis));
      toast.success('CV analysed again from the original file.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.isError) return <ErrorState title="Could not load your CV analysis" error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data?.resume || !a)
    return (
      <>
        <PageHeader title="CV analysis" />
        <EmptyState icon={<Sparkles className="size-6" />} title="No CV yet" description="Upload your CV first. We will extract your skills and experience here." action={<LinkButton to="/cv">Upload CV</LinkButton>} />
      </>
    );

  const update = (patch: Partial<ResumeAnalysis>) => {
    setA({ ...a, ...patch });
    setDirty(true);
  };

  return (
    <div className="pb-20">
      <PageHeader
        title="CV analysis"
        description={<>From <span className="font-medium text-zinc-700">{q.data.resume.originalName}</span>. Check the details and fix anything we got wrong. Matches use what you save here.</>}
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw className="size-4" />} loading={reanalyze.isPending} onClick={() => reanalyze.mutate()}>
              Analyse again
            </Button>
            <Button icon={<Save className="size-4" />} loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
              Save changes
            </Button>
          </>
        }
      />

      <Notice className="mb-6" tone="info" icon={<Sparkles className="size-4" />} title={`Extracted automatically by the ${q.data.resume.analysis.analyzedBy === 'ai' ? 'AI-assisted' : 'built-in'} analyser`}>
        This is a best effort and can miss or misread details. What you save here is what matching uses.
      </Notice>

      <div className="grid gap-6">
        <Card className="p-5">
          <SectionTitle title="Technical skills" description="These drive skill matching. Add anything we missed." right={<Wrench className="size-4 text-zinc-400" />} />
          <TagInput value={a.skills} onChange={(skills) => update({ skills })} suggestions={SKILL_SUGGESTIONS} placeholder="Type a skill and press Enter" max={150} />
          {a.softSkills.length > 0 && (
            <div className="mt-5">
              <p className="label">Soft skills</p>
              <TagInput value={a.softSkills} onChange={(softSkills) => update({ softSkills })} max={50} />
            </div>
          )}
        </Card>

        <Card className="p-5">
          <SectionTitle title="Summary" />
          <Textarea value={a.summary} onChange={(e) => update({ summary: e.target.value })} rows={3} maxLength={3000} />
          <div className="mt-4 max-w-48">
            <Field label="Years of work experience" hint="Includes internships.">
              <Input type="number" min={0} max={60} step={0.1} value={a.yearsOfExperience} onChange={(e) => update({ yearsOfExperience: Number(e.target.value) || 0 })} />
            </Field>
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="Education"
            right={<Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => update({ education: [...a.education, { institution: '', degree: '', field: '', startYear: '', endYear: '', score: '' }] })}>Add</Button>}
          />
          {!a.education.length && <p className="flex items-center gap-2 text-sm text-zinc-500"><GraduationCap className="size-4" /> No education found. Add it here.</p>}
          <div className="space-y-4">
            {a.education.map((e, i) => (
              <div key={i} className="grid gap-3 rounded-lg border border-zinc-200 p-3 sm:grid-cols-6">
                <Field label="Institution" className="sm:col-span-3"><Input value={e.institution} onChange={(ev) => update({ education: a.education.map((x, j) => (j === i ? { ...x, institution: ev.target.value } : x)) })} /></Field>
                <Field label="Degree" className="sm:col-span-3"><Input value={e.degree} onChange={(ev) => update({ education: a.education.map((x, j) => (j === i ? { ...x, degree: ev.target.value } : x)) })} /></Field>
                <Field label="Field" className="sm:col-span-2"><Input value={e.field} onChange={(ev) => update({ education: a.education.map((x, j) => (j === i ? { ...x, field: ev.target.value } : x)) })} /></Field>
                <Field label="Start"><Input value={e.startYear} onChange={(ev) => update({ education: a.education.map((x, j) => (j === i ? { ...x, startYear: ev.target.value } : x)) })} /></Field>
                <Field label="End"><Input value={e.endYear} onChange={(ev) => update({ education: a.education.map((x, j) => (j === i ? { ...x, endYear: ev.target.value } : x)) })} /></Field>
                <Field label="Grade"><Input value={e.score} onChange={(ev) => update({ education: a.education.map((x, j) => (j === i ? { ...x, score: ev.target.value } : x)) })} /></Field>
                <div className="flex items-end">
                  <Button size="sm" variant="ghost" aria-label="Remove education" icon={<Trash2 className="size-4" />} onClick={() => update({ education: a.education.filter((_, j) => j !== i) })} />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="Experience"
            right={<Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => update({ experience: [...a.experience, { title: '', company: '', duration: '', description: '' }] })}>Add</Button>}
          />
          {!a.experience.length && <p className="flex items-center gap-2 text-sm text-zinc-500"><BriefcaseBusiness className="size-4" /> No experience found. That is fine for many internships.</p>}
          <div className="space-y-4">
            {a.experience.map((e, i) => (
              <div key={i} className="grid gap-3 rounded-lg border border-zinc-200 p-3 sm:grid-cols-3">
                <Field label="Title"><Input value={e.title} onChange={(ev) => update({ experience: a.experience.map((x, j) => (j === i ? { ...x, title: ev.target.value } : x)) })} /></Field>
                <Field label="Company"><Input value={e.company} onChange={(ev) => update({ experience: a.experience.map((x, j) => (j === i ? { ...x, company: ev.target.value } : x)) })} /></Field>
                <Field label="Duration"><Input value={e.duration} onChange={(ev) => update({ experience: a.experience.map((x, j) => (j === i ? { ...x, duration: ev.target.value } : x)) })} /></Field>
                <Field label="Description" className="sm:col-span-3"><Textarea rows={3} value={e.description} onChange={(ev) => update({ experience: a.experience.map((x, j) => (j === i ? { ...x, description: ev.target.value } : x)) })} /></Field>
                <div className="sm:col-span-3">
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => update({ experience: a.experience.filter((_, j) => j !== i) })}>Remove</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="Projects"
            right={<Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => update({ projects: [...a.projects, { name: '', description: '', technologies: [] }] })}>Add</Button>}
          />
          {!a.projects.length && <p className="flex items-center gap-2 text-sm text-zinc-500"><FolderGit2 className="size-4" /> No projects found.</p>}
          <div className="space-y-4">
            {a.projects.map((p, i) => (
              <div key={i} className="grid gap-3 rounded-lg border border-zinc-200 p-3">
                <Field label="Project name"><Input value={p.name} onChange={(ev) => update({ projects: a.projects.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)) })} /></Field>
                <Field label="Description"><Textarea rows={2} value={p.description} onChange={(ev) => update({ projects: a.projects.map((x, j) => (j === i ? { ...x, description: ev.target.value } : x)) })} /></Field>
                <Field label="Technologies"><TagInput value={p.technologies} onChange={(technologies) => update({ projects: a.projects.map((x, j) => (j === i ? { ...x, technologies } : x)) })} max={40} /></Field>
                <div>
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => update({ projects: a.projects.filter((_, j) => j !== i) })}>Remove</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Certifications and achievements" right={<Award className="size-4 text-zinc-400" />} />
          <TagInput value={a.qualifications} onChange={(qualifications) => update({ qualifications })} placeholder="Add a certification and press Enter" max={40} />
        </Card>
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur lg:left-60" role="region" aria-label="Unsaved changes">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <p className="text-sm text-zinc-600">You have unsaved changes.</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => { setDirty(false); setA(structuredClone(q.data!.resume!.analysis)); }}>Discard</Button>
              <Button loading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
