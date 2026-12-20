import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button, Field, Notice, PasswordInput } from '../../components/ui';
import { AuthLayout, FormError, PasswordRules } from './AuthLayout';
import { passwordRule } from './Register';

const schema = z.object({ password: passwordRule, confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type Form = z.infer<typeof schema>;

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const validToken = /^[a-f\d]{64}$/i.test(token);
  const { register, handleSubmit, formState, watch } = useForm<Form>({ resolver: zodResolver(schema), mode: 'onTouched' });
  const [error, setError] = useState('');
  const { refresh } = useAuth();
  const nav = useNavigate();
  return (
    <AuthLayout title="Choose a new password" subtitle="You will be signed out on every other device." footer={<Link to="/forgot-password" className="link">Need a new link?</Link>}>
      {!validToken ? (
        <Notice tone="warning" title="This link is incomplete">
          Open the link from your reset email again, or request a new one.
        </Notice>
      ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={handleSubmit(async ({ password }) => {
            setError('');
            try {
              await api.post('/auth/reset-password', { token, password });
              await refresh();
              toast.success('Password changed. You are logged in.');
              nav('/dashboard', { replace: true });
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
        >
          <div>
            <Field label="New password" error={formState.errors.password?.message}>
              <PasswordInput autoComplete="new-password" autoFocus {...register('password')} />
            </Field>
            <PasswordRules value={watch('password') ?? ''} />
          </div>
          <Field label="Confirm password" error={formState.errors.confirm?.message}>
            <PasswordInput autoComplete="new-password" {...register('confirm')} />
          </Field>
          <FormError message={error} />
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Save new password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
