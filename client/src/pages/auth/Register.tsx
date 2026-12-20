import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button, Field, Input, PasswordInput } from '../../components/ui';
import { AuthLayout, FormError, PasswordRules } from './AuthLayout';

export const passwordRule = z
  .string()
  .min(8, 'At least 8 characters')
  .max(128, 'At most 128 characters')
  .regex(/[A-Za-z]/, 'Include a letter')
  .regex(/\d/, 'Include a number');

const schema = z
  .object({ name: z.string().trim().min(1, 'Enter your name').max(100), email: z.email('Enter a valid email address'), password: passwordRule, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type Form = z.infer<typeof schema>;

export default function Register() {
  const { register, handleSubmit, formState, watch } = useForm<Form>({ resolver: zodResolver(schema), mode: 'onTouched' });
  const [error, setError] = useState('');
  const { refresh } = useAuth();
  const nav = useNavigate();
  const onSubmit = async ({ name, email, password }: Form) => {
    setError('');
    try {
      await api.post('/auth/register', { name, email, password });
      // The next step is the CV upload: tell the sign-in redirect where to go.
      nav('/register', { replace: true, state: { from: '/cv' } });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <AuthLayout title="Create your account" subtitle="It takes a minute. Then upload your CV." footer={<>Already have an account? <Link to="/login" className="link">Log in</Link></>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Field label="Full name" error={formState.errors.name?.message}>
          <Input autoComplete="name" autoFocus {...register('name')} />
        </Field>
        <Field label="Email" error={formState.errors.email?.message}>
          <Input type="email" autoComplete="email" {...register('email')} />
        </Field>
        <div>
          <Field label="Password" error={formState.errors.password?.message}>
            <PasswordInput autoComplete="new-password" {...register('password')} />
          </Field>
          <PasswordRules value={watch('password') ?? ''} />
        </div>
        <Field label="Confirm password" error={formState.errors.confirm?.message}>
          <PasswordInput autoComplete="new-password" {...register('confirm')} />
        </Field>
        <FormError message={error} />
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          {formState.isSubmitting ? 'Creating your account…' : 'Create account'}
        </Button>
        <p className="text-center text-xs text-zinc-500">Your CV and data stay private. You can delete everything at any time.</p>
      </form>
    </AuthLayout>
  );
}
