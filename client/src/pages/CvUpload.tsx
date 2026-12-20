import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDropzone } from 'react-dropzone';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import clsx from 'clsx';
import { ArrowRight, CheckCircle2, Download, FileText, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import { api, downloadFile, errorMessage } from '../lib/api';
import type { Resume } from '../lib/types';
import { formatBytes, formatDateTime } from '../lib/format';
import { Badge, Button, Card, ConfirmDialog, ErrorState, LinkButton, Notice, PageHeader, Skeleton } from '../components/ui';
import { useAuth } from '../hooks/useAuth';

const ACCEPT = {
  'application/pdf': ['.pdf'],
  'application/msword': ['.doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
};

export default function CvUpload() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [progress, setProgress] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The server's limit (4 MB when hosted on Vercel, 8 MB otherwise).
  const health = useQuery({ queryKey: ['health'], queryFn: async () => (await api.get<{ maxUploadMb?: number }>('/health')).data, staleTime: 3600_000 });
  const maxMb = health.data?.maxUploadMb ?? 4;
  const q = useQuery({ queryKey: ['resume'], queryFn: async () => (await api.get<{ resume: Resume | null; aiAvailable: boolean }>('/resume')).data });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      setProgress(0);
      const r = await api.post<{ resume: Resume; aiUsed: boolean }>('/resume', fd, {
        onUploadProgress: (e) => e.total && setProgress(Math.round((e.loaded / e.total) * 100)),
        timeout: 120000,
      });
      return r.data;
    },
    onSuccess: (d) => {
      qc.setQueryData(['resume'], (old: { aiAvailable: boolean } | undefined) => ({ resume: d.resume, aiAvailable: old?.aiAvailable ?? false }));
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      refresh();
      toast.success(`CV analysed${d.aiUsed ? ' with AI' : ''}: ${d.resume.analysis.skills.length} skills found`);
      nav('/cv/analysis');
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setProgress(null),
  });

  const del = useMutation({
    mutationFn: () => api.delete('/resume'),
    onSuccess: () => {
      qc.setQueryData(['resume'], (old: { aiAvailable: boolean } | undefined) => ({ resume: null, aiAvailable: old?.aiAvailable ?? false }));
      refresh();
      setConfirmDelete(false);
      toast.success('CV deleted');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const dz = useDropzone({
    accept: ACCEPT,
    maxFiles: 1,
    maxSize: maxMb * 1024 * 1024,
    disabled: upload.isPending,
    onDropAccepted: (files) => upload.mutate(files[0]),
    onDropRejected: (r) => toast.error(r[0]?.errors[0]?.code === 'file-too-large' ? `File is larger than ${maxMb} MB.` : 'Please choose a PDF, DOC or DOCX file.'),
  });

  const resume = q.data?.resume;

  return (
    <div>
      <PageHeader title="Your CV" description="Upload your CV and we will find your skills, education, projects and experience. You can review and correct everything." />

      {q.isError ? (
        <ErrorState title="Could not load your CV" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <Skeleton className="h-56 w-full" />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <div
              {...dz.getRootProps()}
              className={clsx(
                'card flex cursor-pointer flex-col items-center justify-center border-2 border-dashed px-6 py-14 text-center transition',
                dz.isDragActive ? 'border-brand-500 bg-brand-50/50' : 'border-zinc-300 hover:border-zinc-400',
                upload.isPending && 'pointer-events-none opacity-80',
              )}
            >
              <input {...dz.getInputProps()} aria-label={resume ? 'Replace your CV: choose a PDF, DOC or DOCX file' : 'Upload your CV: choose a PDF, DOC or DOCX file'} />
              <div className="flex size-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <UploadCloud className="size-6" />
              </div>
              {upload.isPending ? (
                <div className="mt-4 w-full max-w-xs" role="status" aria-live="polite">
                  <p className="text-sm font-medium text-zinc-900">{progress !== null && progress < 100 ? `Uploading… ${progress}%` : 'Reading and analysing your CV…'}</p>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                    <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progress ?? 100}%` }} />
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-4 text-sm font-medium text-zinc-900">{dz.isDragActive ? 'Drop your CV here' : resume ? 'Drop a new file to replace your CV' : 'Drag and drop your CV here'}</p>
                  <p className="mt-1 text-xs text-zinc-500">PDF, DOC or DOCX · up to {maxMb} MB · or click to choose a file</p>
                  <span className="btn btn-sm btn-secondary mt-4">Choose a file</span>
                </>
              )}
            </div>
            <p className="mt-3 text-xs text-zinc-500">Your CV is stored privately. It is never sent to job sites, never made public, and you can delete it at any time.</p>
            {upload.isError && (
              <Notice className="mt-4" tone="error" title="The upload did not work">
                {errorMessage(upload.error)} Scanned or image-only CVs cannot be read; export a text-based PDF or DOCX instead.
              </Notice>
            )}
          </div>

          <div className="lg:col-span-2">
            {resume ? (
              <Card className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600">
                    <FileText className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-zinc-900">{resume.originalName}</p>
                    <p className="text-xs text-zinc-500">
                      {formatBytes(resume.size)} · uploaded {formatDateTime(resume.updatedAt)}
                    </p>
                  </div>
                </div>
                <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
                  {[
                    ['Skills', resume.analysis.skills.length],
                    ['Projects', resume.analysis.projects.length],
                    ['Education', resume.analysis.education.length],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-lg bg-zinc-50 py-2.5">
                      <dt className="text-[11px] text-zinc-500">{k}</dt>
                      <dd className="text-lg font-semibold text-zinc-900 tabular-nums">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {resume.analysis.skills.slice(0, 12).map((s) => (
                    <Badge key={s} tone="brand">{s}</Badge>
                  ))}
                  {resume.analysis.skills.length > 12 && <Badge>+{resume.analysis.skills.length - 12}</Badge>}
                </div>
                <p className="mt-4 flex items-center gap-1.5 text-xs text-zinc-500">
                  <CheckCircle2 className="size-3.5 text-emerald-600" />
                  Analysed by {resume.analysis.analyzedBy === 'ai' ? 'AI + rules' : 'built-in analyser'}
                  {resume.editedByUser && ' · edited by you'}
                </p>
                <p className="mt-1 text-xs text-zinc-500">Automatic extraction can miss or misread details. Please check the analysis.</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <LinkButton to="/cv/analysis" className="flex-row-reverse" icon={<ArrowRight className="size-4" aria-hidden />}>
                    Review analysis
                  </LinkButton>
                  <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => downloadFile('/resume/file', resume.originalName).catch((e) => toast.error(errorMessage(e)))}>
                    Download
                  </Button>
                  <Button variant="secondary" icon={<RefreshCw className="size-4" />} onClick={dz.open}>
                    Replace
                  </Button>
                  <Button variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" icon={<Trash2 className="size-4" />} onClick={() => setConfirmDelete(true)}>
                    Delete
                  </Button>
                </div>
              </Card>
            ) : (
              <Card className="p-5">
                <h3 className="text-sm font-semibold text-zinc-900">What we look for</h3>
                <ul className="mt-3 space-y-2 text-sm text-zinc-600">
                  <li>• Technical skills like React, Node.js, Python, SQL, Git and AI/ML</li>
                  <li>• Education, with degree, college and years</li>
                  <li>• Internships and work experience</li>
                  <li>• Projects and the technologies they use</li>
                  <li>• Certifications and achievements</li>
                </ul>
                <p className="mt-4 text-xs text-zinc-500">Scanned image CVs cannot be read. Please upload a text-based PDF or Word file. Extraction is automatic and can make mistakes, so you can correct everything afterwards.</p>
                <Link to="/preferences" className="link mt-3 inline-block text-[13px]">No CV at hand? Set your preferences first</Link>
              </Card>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => del.mutate()}
        loading={del.isPending}
        title="Delete your CV?"
        confirmLabel="Delete CV"
        description="This permanently removes the file and its analysis. It cannot be undone. Match scores will be recalculated without your CV skills."
      />
    </div>
  );
}
