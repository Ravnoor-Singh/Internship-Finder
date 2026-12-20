import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BellRing,
  BriefcaseBusiness,
  Check,
  FileDown,
  FileText,
  Gauge,
  Globe2,
  Layers,
  Link2,
  Lock,
  Radar,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Logo } from '../components/layout/Logo';
import { LinkButton } from '../components/ui';
import { useAuth } from '../hooks/useAuth';

/** Platforms the app searches directly or prepares search links for (see the Job sources page). */
const SOURCES = ['Company career boards', 'Himalayas', 'Remotive', 'Remote OK', 'We Work Remotely', 'Simplify', 'Google Jobs', 'Adzuna', 'Jooble', 'Wellfound', 'Y Combinator', 'Welcome to the Jungle', 'Internshala', 'LinkedIn', 'Indeed'];

const STEPS = [
  { icon: FileText, title: 'Upload your CV', text: 'PDF, DOC or DOCX. Skills, education, projects and experience are extracted, and you can correct anything.' },
  { icon: SlidersHorizontal, title: 'Say what you want', text: 'Roles, stipend and currency, remote or on-site, countries and cities, duration and visa needs.' },
  { icon: Layers, title: 'Search every source at once', text: 'Official APIs and public feeds run in parallel. Sites without automated access get ready-made search links.' },
  { icon: Gauge, title: 'See why each role fits', text: 'Every listing gets a 0–100% match with matching skills, missing skills and possible eligibility issues.' },
];

const FEATURES = [
  { icon: Radar, title: 'One search, many platforms', text: 'Remote boards, company career pages and aggregators are searched together, with duplicates merged into one listing.' },
  { icon: Gauge, title: 'Explainable match scores', text: 'Each score is broken down: title, skills, stipend, location, work mode and experience. No black box.' },
  { icon: BriefcaseBusiness, title: 'Application tracker', text: 'Move internships from saved to applied, interview and offer. Add notes and follow-up reminders.' },
  { icon: BellRing, title: 'Scheduled searches and alerts', text: 'Run searches daily or weekly and get notified only about strong new matches.' },
  { icon: FileDown, title: 'PDF and CSV reports', text: 'A clean report with clickable apply links, or a spreadsheet for your own tracking.' },
  { icon: Link2, title: 'Import any listing', text: 'Found something elsewhere? Paste its link to score it and track it with everything else.' },
];

const MANUAL = ['Open a dozen job sites, one by one', 'Re-type the same filters everywhere', 'Read every listing to see if it fits', 'Lose track of where you applied'];
const WITH_APP = ['One search across every connected source', 'Your preferences applied everywhere', 'A ranked list that explains each match', 'One tracker for every application'];

export default function Landing() {
  const { user } = useAuth();
  useEffect(() => {
    document.title = 'Internship Finder · Internships that fit your CV';
  }, []);
  const primary = user ? { to: '/dashboard', label: 'Open your dashboard' } : { to: '/register', label: 'Get started free' };

  return (
    <div className="min-h-screen bg-white">
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="sticky top-0 z-30 border-b border-transparent bg-white/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <Link to="/" aria-label="Internship Finder home">
            <Logo />
          </Link>
          <nav aria-label="Account" className="flex items-center gap-2">
            {user ? (
              <LinkButton to="/dashboard" variant="dark" icon={<ArrowRight className="size-4" aria-hidden />} className="flex-row-reverse">
                Dashboard
              </LinkButton>
            ) : (
              <>
                <LinkButton to="/login" variant="ghost">Log in</LinkButton>
                <LinkButton to="/register" variant="dark">Create account</LinkButton>
              </>
            )}
          </nav>
        </div>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-48 h-[520px] bg-[radial-gradient(55%_60%_at_50%_0%,var(--color-brand-100),transparent)]" />
          <div className="relative mx-auto max-w-6xl px-4 pt-14 pb-16 text-center sm:px-6 sm:pt-20">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-600 shadow-card">
              <BadgeCheck className="size-3.5 text-brand-600" aria-hidden /> Real listings only, with their original apply links
            </span>
            <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-zinc-900 sm:text-6xl sm:leading-[1.05]">
              Find internships that actually fit your CV.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base text-zinc-600 sm:text-lg">
              Stop searching job sites one by one. Upload your CV, set your preferences once, and get one ranked list from many platforms, with a clear reason behind every match.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <LinkButton to={primary.to} size="lg" className="w-full flex-row-reverse sm:w-auto" icon={<ArrowRight className="size-4" aria-hidden />}>
                {primary.label}
              </LinkButton>
              {!user && (
                <LinkButton to="/login" size="lg" variant="secondary" className="w-full sm:w-auto">
                  I already have an account
                </LinkButton>
              )}
            </div>
            <p className="mt-4 text-xs text-zinc-500">Free to use. Your CV stays private and can be deleted at any time.</p>

            {/* Product preview: an illustrative layout, clearly labelled, not real data */}
            <figure className="mx-auto mt-14 max-w-4xl rounded-2xl border border-zinc-200 bg-zinc-50 p-2 text-left shadow-pop">
              <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
                <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5">
                  <div className="flex items-center gap-1.5" aria-hidden>
                    <span className="size-2.5 rounded-full bg-zinc-200" />
                    <span className="size-2.5 rounded-full bg-zinc-200" />
                    <span className="size-2.5 rounded-full bg-zinc-200" />
                  </div>
                  <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-500">Example layout · not a real listing</span>
                </div>
                <div className="grid gap-0 sm:grid-cols-[1fr_15rem]">
                  <div className="p-5 sm:p-6">
                    <div className="flex items-start gap-4">
                      <div className="flex size-14 shrink-0 items-center justify-center rounded-full border-[5px] border-emerald-400 text-sm font-semibold text-emerald-700">88%</div>
                      <div className="min-w-0">
                        <p className="font-semibold text-zinc-900">Full Stack Developer Intern</p>
                        <p className="text-sm text-zinc-500">Remote · 6 months · stipend stated</p>
                        <p className="mt-3 text-[13px] font-medium text-zinc-800">Why it matches</p>
                        <ul className="mt-1.5 space-y-1 text-sm text-zinc-700">
                          {['React and Node.js are in your CV', 'The title matches a role you selected', 'The stipend fits your range', 'Remote, open to applicants in your country'].map((t) => (
                            <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />{t}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                  <div className="border-t border-zinc-100 bg-zinc-50/60 p-5 sm:border-t-0 sm:border-l">
                    <p className="eyebrow">Skills</p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                      {['React', 'Node.js', 'MongoDB'].map((s) => (
                        <span key={s} className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800 ring-1 ring-emerald-200">{s}</span>
                      ))}
                      <span className="rounded-md bg-amber-50 px-1.5 py-0.5 font-medium text-amber-900 ring-1 ring-amber-200">Docker · to learn</span>
                    </div>
                    <p className="eyebrow mt-5">Score breakdown</p>
                    <div className="mt-2 space-y-2" aria-hidden>
                      {[['Title', 92], ['Skills', 80], ['Stipend', 100], ['Location', 90]].map(([k, v]) => (
                        <div key={k}>
                          <div className="flex justify-between text-[11px] text-zinc-500"><span>{k}</span><span>{v}%</span></div>
                          <div className="mt-0.5 h-1.5 rounded-full bg-zinc-200"><div className="h-full rounded-full bg-brand-500" style={{ width: `${v}%` }} /></div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <figcaption className="sr-only">An example of how a match is explained: score, reasons, matching and missing skills, and the score breakdown.</figcaption>
            </figure>
          </div>
        </section>

        {/* Sources */}
        <section aria-labelledby="sources-title" className="border-y border-zinc-100 bg-zinc-50/60 py-8">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 id="sources-title" className="eyebrow mb-4 text-center">Searches and search links across</h2>
            <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-medium text-zinc-500">
              {SOURCES.map((s) => <li key={s}>{s}</li>)}
            </ul>
            <p className="mt-4 text-center text-xs text-zinc-400">Sites that do not allow automated access are never scraped: you get prepared search links instead.</p>
          </div>
        </section>

        {/* Why */}
        <section aria-labelledby="why-title" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="why-title" className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">Less time searching. More time applying.</h2>
            <p className="mt-3 text-zinc-600">Internships are spread across remote boards, career pages and aggregators. Internship Finder brings them into one place and tells you which ones are worth your time.</p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2">
            <div className="card p-6">
              <p className="eyebrow">Searching by hand</p>
              <ul className="mt-4 space-y-3">
                {MANUAL.map((t) => (
                  <li key={t} className="flex items-start gap-2.5 text-sm text-zinc-600"><X className="mt-0.5 size-4 shrink-0 text-zinc-400" aria-hidden />{t}</li>
                ))}
              </ul>
            </div>
            <div className="card border-brand-200 p-6 ring-1 ring-brand-100">
              <p className="eyebrow text-brand-700">With Internship Finder</p>
              <ul className="mt-4 space-y-3">
                {WITH_APP.map((t) => (
                  <li key={t} className="flex items-start gap-2.5 text-sm text-zinc-800"><Check className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />{t}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section aria-labelledby="how-title" className="bg-zinc-50/70 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 id="how-title" className="text-center text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">From CV to shortlist in four steps</h2>
            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((s, i) => (
                <li key={s.title} className="card p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex size-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600" aria-hidden>
                      <s.icon className="size-[18px]" />
                    </div>
                    <span className="text-xs font-semibold text-zinc-400" aria-hidden>0{i + 1}</span>
                  </div>
                  <h3 className="font-semibold text-zinc-900">{s.title}</h3>
                  <p className="mt-1.5 text-sm text-zinc-600">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Features */}
        <section aria-labelledby="features-title" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 id="features-title" className="text-center text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">Everything for your internship search</h2>
          <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title}>
                <f.icon className="size-5 text-brand-600" aria-hidden />
                <h3 className="mt-3 font-semibold text-zinc-900">{f.title}</h3>
                <p className="mt-1.5 text-sm text-zinc-600">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Trust */}
        <section aria-labelledby="trust-title" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="card p-6 lg:col-span-2">
              <ShieldCheck className="size-5 text-brand-600" aria-hidden />
              <h2 id="trust-title" className="mt-3 text-lg font-semibold text-zinc-900">Private and honest by design</h2>
              <ul className="mt-3 grid gap-2 text-sm text-zinc-600 sm:grid-cols-2">
                <li className="flex gap-2"><Lock className="mt-0.5 size-4 shrink-0 text-zinc-400" aria-hidden />Your CV is stored privately and never sent to job sites.</li>
                <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-zinc-400" aria-hidden />Listings are never invented; every link goes to the original posting.</li>
                <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-zinc-400" aria-hidden />Each site's rules are respected; logins are never bypassed.</li>
                <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-zinc-400" aria-hidden />Delete your account and every piece of your data in one step.</li>
              </ul>
            </div>
            <div className="card flex flex-col p-6">
              <Globe2 className="size-5 text-brand-600" aria-hidden />
              <h3 className="mt-3 text-lg font-semibold text-zinc-900">Wherever you want to work</h3>
              <p className="mt-1.5 text-sm text-zinc-600">India, Europe, Singapore, the US and Canada, or remote from anywhere, with stipends converted to your currency.</p>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="flex flex-col items-start gap-6 rounded-2xl bg-zinc-900 px-6 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-10">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">Ready to find your internship?</h2>
              <p className="mt-1.5 text-sm text-zinc-400">Set up takes about two minutes. Match scores are estimates, never a guarantee of selection.</p>
            </div>
            <Link to={primary.to} className="btn btn-lg flex-row-reverse bg-white text-zinc-900 hover:bg-zinc-100">
              <ArrowRight className="size-4" aria-hidden />
              {primary.label}
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-100">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3">
            <Logo compact />
            <span>Internship Finder</span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
            {user ? <Link to="/dashboard" className="hover:text-zinc-900">Dashboard</Link> : <><Link to="/login" className="hover:text-zinc-900">Log in</Link><Link to="/register" className="hover:text-zinc-900">Create account</Link></>}
          </nav>
        </div>
      </footer>
    </div>
  );
}
