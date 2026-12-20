import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button, Field, Input, PasswordInput } from '../../components/ui';
import { AuthLayout, FormError } from './AuthLayout';

const schema = z.object({ email: z.email('Enter a valid email address'), password: z.string().min(1, 'Enter your password') });
type Form = z.infer<typeof schema>;

export default function Login() {
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema) });
  const [error, setError] = useState('');
  const { refresh } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const onSubmit = async (v: Form) => {
    setError('');
    try {
      await api.post('/auth/login', v);
      await refresh();
      nav((loc.state as { from?: string } | null)?.from ?? '/dashboard', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <AuthLayout title="Welcome back" subtitle="Log in to see your matched internships." footer={<>New here? <Link to="/register" className="link">Create an account</Link></>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Field label="Email" error={formState.errors.email?.message}>
          <Input type="email" autoComplete="email" autoFocus {...register('email')} />
        </Field>
        <Field label="Password" error={formState.errors.password?.message}>
          <PasswordInput autoComplete="current-password" {...register('password')} />
        </Field>
        <div className="flex justify-end">
          <Link to="/forgot-password" className="link text-[13px]">Forgot password?</Link>
        </div>
        <FormError message={error} />
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          {formState.isSubmitting ? 'Logging in…' : 'Log in'}
        </Button>
      </form>
    </AuthLayout>
  );
}
