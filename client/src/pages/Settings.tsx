import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../hooks/useAuth';
import { Button, Card, Field, Input, Modal, PageHeader, PasswordInput, SectionTitle, Toggle } from '../components/ui';

export default function Settings() {
  const { user, refresh, logout } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const health = useQuery({ queryKey: ['health'], queryFn: async () => (await api.get<{ ai: boolean; email: boolean; fx: { source: string; fetchedAt: string } | null }>('/health')).data });
  const [name, setName] = useState('');
  const [inApp, setInApp] = useState(true);
  const [email, setEmail] = useState(false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [del, setDel] = useState({ open: false, password: '' });

  useEffect(() => {
    if (user) {
      setName(user.name);
      setInApp(user.notificationSettings?.inApp ?? true);
      setEmail(user.notificationSettings?.email ?? false);
    }
  }, [user]);

  const saveProfile = useMutation({
    mutationFn: () => api.patch('/account', { name, notificationSettings: { inApp, email } }),
    onSuccess: () => {
      refresh();
      toast.success('Profile saved');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const changePw = useMutation({
    mutationFn: () => api.post('/account/password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword }),
    onSuccess: () => {
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed. Other devices were signed out.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const logoutAll = useMutation({
    mutationFn: () => api.post('/auth/logout-all'),
    onSuccess: async () => {
      qc.clear();
      await logout();
      nav('/login');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const deleteAccount = useMutation({
    mutationFn: () => api.delete('/account', { data: { password: del.password } }),
    onSuccess: async () => {
      qc.clear();
      await logout();
      nav('/');
      toast.success('Your account and all its data were deleted.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const pwError = pw.confirm && pw.confirm !== pw.newPassword ? 'Passwords do not match' : '';
  const newPwOk = pw.newPassword.length >= 8 && /[A-Za-z]/.test(pw.newPassword) && /\d/.test(pw.newPassword);

  return (
    <div className="max-w-3xl">
      <PageHeader title="Account settings" />
      <div className="space-y-6">
        <Card className="p-5">
          <SectionTitle title="Profile" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Email" hint="Email cannot be changed."><Input value={user?.email ?? ''} disabled /></Field>
          </div>
          <div className="mt-5 space-y-2 border-t border-zinc-100 pt-4">
            <Toggle label="In-app notifications" description="New matches, finished searches and follow-up reminders." checked={inApp} onChange={setInApp} />
            <Toggle label="Email notifications" description={health.data?.email ? 'Sent to your account email.' : 'Email is not configured on this server yet (SMTP settings).'} checked={email} onChange={setEmail} />
          </div>
          <div className="mt-4 flex justify-end"><Button loading={saveProfile.isPending} onClick={() => saveProfile.mutate()}>Save profile</Button></div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Password" />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Current password"><PasswordInput autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
            <Field label="New password" hint="8+ characters, a letter and a number" error={pw.newPassword && !newPwOk ? 'Use 8+ characters with a letter and a number' : undefined}><PasswordInput autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
            <Field label="Confirm new password" error={pwError}><PasswordInput autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
          </div>
          <div className="mt-4 flex justify-end"><Button loading={changePw.isPending} disabled={!pw.currentPassword || !newPwOk || pw.confirm !== pw.newPassword} onClick={() => changePw.mutate()}>Change password</Button></div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Server features" description="Optional features enabled by the server administrator." />
          <ul className="space-y-1.5 text-sm text-zinc-700">
            <li>AI CV analysis: <b>{health.data?.ai ? 'On' : 'Off (built-in analyser in use)'}</b></li>
            <li>Email: <b>{health.data?.email ? 'On' : 'Off'}</b></li>
            <li>Exchange rates: <b>{health.data?.fx ? `${health.data.fx.source}` : 'Not loaded yet'}</b></li>
          </ul>
        </Card>

        <Card className="p-5">
          <SectionTitle title="Sessions" />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-zinc-600">Sign out on every device, including this one.</p>
            <Button variant="secondary" loading={logoutAll.isPending} onClick={() => logoutAll.mutate()}>Sign out everywhere</Button>
          </div>
        </Card>

        <Card className="border-red-200 p-5">
          <SectionTitle title="Delete account" description="Permanently deletes your account, CV, preferences, matches, saved internships, applications, imports, reports and notifications. This cannot be undone." />
          <Button variant="danger" onClick={() => setDel({ open: true, password: '' })}>Delete my account</Button>
        </Card>
      </div>

      <Modal
        open={del.open}
        onClose={() => setDel({ open: false, password: '' })}
        title="Delete your account?"
        footer={<><Button variant="secondary" onClick={() => setDel({ open: false, password: '' })}>Cancel</Button><Button variant="danger" disabled={!del.password} loading={deleteAccount.isPending} onClick={() => deleteAccount.mutate()}>Delete permanently</Button></>}
      >
        <p className="mb-4 text-sm text-zinc-600">This cannot be undone. Enter your password to confirm.</p>
        <Field label="Password"><PasswordInput autoComplete="current-password" value={del.password} onChange={(e) => setDel({ ...del, password: e.target.value })} /></Field>
      </Modal>
    </div>
  );
}
