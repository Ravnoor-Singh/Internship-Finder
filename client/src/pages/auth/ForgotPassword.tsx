import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { MailCheck, MailWarning } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { Button, Field, Input, Notice } from '../../components/ui';
import { AuthLayout, FormError } from './AuthLayout';

const schema = z.object({ email: z.email('Enter a valid email address') });

export default function ForgotPassword() {
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(schema) });
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  // Whether this server can send email at all (says nothing about any account).
  const health = useQuery({ queryKey: ['health'], queryFn: async () => (await api.get<{ email?: boolean }>('/health')).data, staleTime: 3600_000, retry: false });
  const noEmail = health.data?.email === false;
  return (
    <AuthLayout title="Reset your password" subtitle="We will email you a link to choose a new password." footer={<Link to="/login" className="link">Back to log in</Link>}>
      {sent ? (
        <div className="flex flex-col items-center py-2 text-center" role="status">
          <MailCheck className="size-8 text-emerald-600" aria-hidden />
          <p className="mt-3 text-sm text-zinc-700">{sent}</p>
          <p className="mt-2 text-xs text-zinc-500">The link expires in 30 minutes. Check your spam folder if it does not arrive.</p>
        </div>
      ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={handleSubmit(async (v) => {
            setError('');
            try {
              const r = await api.post('/auth/forgot-password', v);
              setSent(r.data.message);
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
        >
          {noEmail && (
            <Notice tone="warning" icon={<MailWarning className="size-4" />} title="Email is not set up on this site">
              Reset emails cannot be delivered right now. Please contact the site owner to reset your password.
            </Notice>
          )}
          <Field label="Email" error={formState.errors.email?.message}>
            <Input type="email" autoComplete="email" autoFocus {...register('email')} />
          </Field>
          <FormError message={error} />
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
