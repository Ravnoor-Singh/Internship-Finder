import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, FileDown, FileText, Gauge, Globe2, Layers, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { Logo } from '../components/layout/Logo';
import { useAuth } from '../hooks/useAuth';

const SOURCES = ['Internshala', 'Himalayas', 'We Work Remotely', 'Simplify', 'Remotive', 'Remote OK', 'Company career pages', 'Wellfound', 'Y Combinator', 'Welcome to the Jungle', 'HiringCafe', 'LinkedIn', 'Indeed'];

const STEPS = [
  { icon: FileText, title: 'Upload your CV', text: 'PDF, DOC or DOCX. We pull out your skills, education, projects and experience. You can edit anything.' },
  { icon: SlidersHorizontal, title: 'Set your preferences', text: 'Roles, stipend range and currency, remote or on-site, countries and cities, start date and more.' },
  { icon: Layers, title: 'Search many sources at once', text: 'Official APIs and feeds are searched in the background. Other sites get ready-made search links.' },
  { icon: Gauge, title: 'See why each role fits', text: 'Every listing gets a 0–100% match with matching skills, missing skills and possible eligibility issues.' },
];

export default function Landing() {
  const { user } = useAuth();
  return (
    <div className="min-h-screen bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <Logo />
        <nav className="flex items-center gap-2">
          {user ? (
            <Link to="/dashboard" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-sm font-medium text-white hover:bg-zinc-800">
              Open dashboard <ArrowRight className="size-4" />
            </Link>
          ) : (
            <>
              <Link to="/login" className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-100">
                Log in
              </Link>
              <Link to="/register" className="inline-flex h-9 items-center rounded-lg bg-zinc-900 px-3.5 text-sm font-medium text-white hover:bg-zinc-800">
                Create account
              </Link>
            </>
          )}
        </nav>
      </header>

      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 -top-40 -z-0 h-[480px] bg-[radial-gradient(60%_60%_at_50%_0%,var(--color-brand-100),transparent)]" />
        <div className="relative mx-auto max-w-6xl px-4 pt-14 pb-16 text-center sm:px-6 sm:pt-20">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-600 shadow-card">
            <BadgeCheck className="size-3.5 text-brand-600" /> Real listings only. Original application links.
          </span>
          <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-zinc-900 sm:text-6xl">
            Find internships that actually fit your CV.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-zinc-600 sm:text-lg">
            Upload your CV, tell us what you want, and search many job platforms in one go. Every role is ranked with a clear match score, and you can export a polished PDF with direct apply links.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link to={user ? '/dashboard' : '/register'} className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand-600 px-5 text-[15px] font-medium text-white shadow-card hover:bg-brand-700">
              Get started free <ArrowRight className="size-4" />
            </Link>
            <Link to="/login" className="inline-flex h-11 items-center rounded-lg border border-zinc-300 bg-white px-5 text-[15px] font-medium text-zinc-800 hover:bg-zinc-50">
              I already have an account
            </Link>
          </div>

          {/* Product preview (illustrative layout, not real data) */}
          <div className="mx-auto mt-14 max-w-4xl rounded-2xl border border-zinc-200 bg-zinc-50 p-2 shadow-pop">
            <div className="rounded-xl border border-zinc-200 bg-white p-4 text-left sm:p-6">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-sm font-semibold text-zinc-900">How a match is explained</p>
                <span className="text-xs text-zinc-400">Example layout</span>
              </div>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="flex size-14 shrink-0 items-center justify-center rounded-full border-4 border-emerald-400 text-sm font-semibold text-emerald-700">92%</div>
                <div className="flex-1">
                  <p className="font-semibold text-zinc-900">Full Stack Developer Intern</p>
                  <p className="text-sm text-zinc-500">Why it matches</p>
                  <ul className="mt-2 space-y-1 text-sm text-zinc-700">
                    <li>✓ React and Node.js are present in your CV.</li>
                    <li>✓ The role matches your selected job preferences.</li>
                    <li>✓ The stipend fits your selected range.</li>
                    <li>✓ The position supports remote work.</li>
                  </ul>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                    {['React', 'Node.js', 'MongoDB'].map((s) => (
                      <span key={s} className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">{s}</span>
                    ))}
                    <span className="rounded-md bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">Docker (missing)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-zinc-100 bg-zinc-50/60 py-8">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <p className="mb-4 text-center text-xs font-semibold tracking-wider text-zinc-400 uppercase">Searches and links across</p>
          <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-medium text-zinc-500">
            {SOURCES.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <h2 className="text-center text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">From CV to shortlist in four steps</h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={s.title} className="card p-5">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex size-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                  <s.icon className="size-[18px]" />
                </div>
                <span className="text-xs font-semibold text-zinc-300">0{i + 1}</span>
              </div>
              <h3 className="font-semibold text-zinc-900">{s.title}</h3>
              <p className="mt-1.5 text-sm text-zinc-600">{s.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          <div className="card p-6 lg:col-span-2">
            <FileDown className="size-5 text-brand-600" />
            <h3 className="mt-3 text-lg font-semibold text-zinc-900">A PDF report you can actually use</h3>
            <p className="mt-1.5 text-sm text-zinc-600">
              Pick all internships, your shortlist, or only roles above a match score. The report has a cover page with your preferences, then one clean card per internship with stipend, location, skills, deadline, link status and a clickable apply link.
            </p>
          </div>
          <div className="card p-6">
            <ShieldCheck className="size-5 text-brand-600" />
            <h3 className="mt-3 text-lg font-semibold text-zinc-900">Private and honest</h3>
            <p className="mt-1.5 text-sm text-zinc-600">Your CV is never public. We respect each site&apos;s rules, never bypass logins, and never invent listings.</p>
          </div>
        </div>
        <div className="mt-4 card flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Globe2 className="size-5 text-brand-600" />
            <p className="text-sm text-zinc-700">India, Europe, Singapore, the US, Canada — or remote from anywhere.</p>
          </div>
          <Link to={user ? '/dashboard' : '/register'} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-sm font-medium text-white hover:bg-zinc-800">
            Start now <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-zinc-100 py-8 text-center text-xs text-zinc-400">
        Internship Finder · Match scores are estimates and never guarantee selection.
      </footer>
    </div>
  );
}
