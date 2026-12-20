import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Eye, FileSpreadsheet, FileText, Trash2 } from 'lucide-react';
import { api, downloadFile, errorMessage, openPdf } from '../lib/api';
import type { Report } from '../lib/types';
import { formatBytes, formatDateTime } from '../lib/format';
import { useState } from 'react';
import { Button, ConfirmDialog, EmptyState, ErrorState, LinkButton, PageHeader, PageSkeleton } from '../components/ui';

function describe(f: Record<string, unknown>) {
  const parts = [({ all: 'All discovered', relevant: 'Relevant', shortlisted: 'Shortlisted' } as Record<string, string>)[String(f.scope)] ?? ''];
  if (f.minScore) parts.push(`≥ ${f.minScore}%`);
  for (const k of ['roles', 'countries', 'workModes', 'sources']) if (Array.isArray(f[k]) && (f[k] as string[]).length) parts.push((f[k] as string[]).join(', '));
  return parts.filter(Boolean).join(' · ');
}

export default function ReportHistory() {
  const qc = useQueryClient();
  const [remove, setRemove] = useState<Report | null>(null);
  const q = useQuery({ queryKey: ['reports'], queryFn: async () => (await api.get<{ items: Report[] }>('/reports')).data.items });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/reports/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reports'] });
      setRemove(null);
      toast.success('Report deleted');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      <PageHeader title="Report history" description="Download or reopen any report you generated." actions={<LinkButton to="/reports">New report</LinkButton>} />
      {q.isLoading && <PageSkeleton rows={2} />}
      {q.isError && <ErrorState title="Could not load your reports" error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && !q.data.length && <EmptyState icon={<FileText className="size-6" />} title="No reports yet" description="Generate your first internship report as a PDF or CSV." action={<LinkButton to="/reports">Create a report</LinkButton>} />}
      {!!q.data?.length && (
        <div className="card divide-y divide-zinc-100">
          {q.data.map((r) => (
            <div key={r._id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${r.format === 'pdf' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}`}>
                  {r.format === 'pdf' ? <FileText className="size-5" /> : <FileSpreadsheet className="size-5" />}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-900">{r.filename}</p>
                  <p className="truncate text-xs text-zinc-500">{formatDateTime(r.createdAt)} · {r.jobCount} internships · {formatBytes(r.size)} · {describe(r.filters)}</p>
                </div>
              </div>
              <div className="flex gap-2">
                {r.format === 'pdf' && <Button size="sm" variant="secondary" icon={<Eye className="size-3.5" />} onClick={() => openPdf(`/reports/${r._id}/download?inline=1`).catch((e) => toast.error(errorMessage(e)))}>Open</Button>}
                <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => downloadFile(`/reports/${r._id}/download`, r.filename).catch((e) => toast.error(errorMessage(e)))}>Download</Button>
                <Button size="sm" variant="ghost" aria-label={`Delete ${r.filename}`} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemove(r)} />
              </div>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!remove}
        onClose={() => setRemove(null)}
        onConfirm={() => remove && del.mutate(remove._id)}
        loading={del.isPending}
        title="Delete this report?"
        description={<>This permanently deletes <span className="font-medium text-zinc-800">{remove?.filename}</span>. You can generate a new one at any time.</>}
      />
    </div>
  );
}
