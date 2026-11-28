import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button, Field, Input } from '../../components/ui';
import { AuthLayout } from './AuthLayout';
import { passwordRule } from './Register';

const schema = z.object({ password: passwordRule, confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type Form = z.infer<typeof schema>;

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema) });
  const [error, setError] = useState('');
  const { refresh } = useAuth();
  const nav = useNavigate();
  return (
    <AuthLayout title="Choose a new password" footer={<Link to="/forgot-password" className="font-medium text-brand-700 hover:underline">Need a new link?</Link>}>
      {!token ? (
        <p className="text-sm text-zinc-600">This page needs the link from your reset email.</p>
      ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={handleSubmit(async ({ password }) => {
            setError('');
            try {
              await api.post('/auth/reset-password', { token, password });
              await refresh();
              nav('/dashboard', { replace: true });
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
        >
          <Field label="New password" hint="At least 8 characters, with a letter and a number." error={formState.errors.password?.message}>
            <Input type="password" autoComplete="new-password" {...register('password')} />
          </Field>
          <Field label="Confirm password" error={formState.errors.confirm?.message}>
            <Input type="password" autoComplete="new-password" {...register('confirm')} />
          </Field>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Save new password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
