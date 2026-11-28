import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { MailCheck } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { Button, Field, Input } from '../../components/ui';
import { AuthLayout } from './AuthLayout';

const schema = z.object({ email: z.email('Enter a valid email') });

export default function ForgotPassword() {
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(schema) });
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  return (
    <AuthLayout title="Reset your password" subtitle="We will email you a link to set a new password." footer={<Link to="/login" className="font-medium text-brand-700 hover:underline">Back to log in</Link>}>
      {sent ? (
        <div className="flex flex-col items-center py-2 text-center">
          <MailCheck className="size-8 text-emerald-600" />
          <p className="mt-3 text-sm text-zinc-700">{sent}</p>
          <p className="mt-2 text-xs text-zinc-500">The link expires in 30 minutes. (In local development without email set up, the link is printed in the server console.)</p>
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
          <Field label="Email" error={formState.errors.email?.message}>
            <Input type="email" autoComplete="email" {...register('email')} />
          </Field>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
