import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { Logo } from '../../components/layout/Logo';

const POINTS = ['Search many job platforms in one go', 'A clear reason behind every match score', 'Track applications, notes and follow-ups', 'Export a PDF with direct apply links'];

export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Internship Finder`;
  }, [title]);
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(0,34rem)]">
      <div className="flex flex-col bg-zinc-50">
        <div className="px-4 py-5 sm:px-8">
          <Link to="/" aria-label="Internship Finder home" className="inline-block rounded-lg">
            <Logo />
          </Link>
        </div>
        <main id="main" className="flex flex-1 items-start justify-center px-4 pt-4 pb-16 sm:pt-10">
          <div className="w-full max-w-sm">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{title}</h1>
            {subtitle && <p className="mt-1.5 text-sm text-zinc-500">{subtitle}</p>}
            <div className="card mt-6 p-5 sm:p-6">{children}</div>
            {footer && <div className="mt-5 text-center text-sm text-zinc-600">{footer}</div>}
          </div>
        </main>
      </div>
      <aside aria-label="About Internship Finder" className="relative hidden overflow-hidden bg-zinc-900 lg:flex lg:flex-col lg:justify-center lg:px-12">
        <div aria-hidden className="pointer-events-none absolute -top-40 -right-40 size-[28rem] rounded-full bg-brand-600/30 blur-3xl" />
        <div className="relative">
          <p className="eyebrow text-brand-300">Internship Finder</p>
          <p className="mt-3 text-2xl font-semibold tracking-tight text-white">Internships that fit your CV, from many platforms, in one ranked list.</p>
          <ul className="mt-8 space-y-3">
            {POINTS.map((p) => (
              <li key={p} className="flex items-start gap-3 text-sm text-zinc-300">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-brand-300" aria-hidden>
                  <Check className="size-3.5" />
                </span>
                {p}
              </li>
            ))}
          </ul>
          <p className="mt-10 text-xs text-zinc-500">Match scores are estimates to help you prioritise. They never guarantee selection.</p>
        </div>
      </aside>
    </div>
  );
}

/** Live checklist for the password rules the server enforces. */
export function PasswordRules({ value }: { value: string }) {
  const rules = [
    { ok: value.length >= 8, text: 'At least 8 characters' },
    { ok: /[A-Za-z]/.test(value), text: 'A letter' },
    { ok: /\d/.test(value), text: 'A number' },
  ];
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1" aria-label="Password requirements">
      {rules.map((r) => (
        <li key={r.text} className={`flex items-center gap-1 text-xs ${r.ok ? 'text-emerald-700' : 'text-zinc-500'}`}>
          <Check className={`size-3.5 ${r.ok ? 'opacity-100' : 'opacity-30'}`} aria-hidden />
          {r.text}
          <span className="sr-only">{r.ok ? '(met)' : '(not met yet)'}</span>
        </li>
      ))}
    </ul>
  );
}

export function FormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      {message}
    </p>
  );
}
