export function Logo({ compact = false, light = false }: { compact?: boolean; light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <rect width="32" height="32" rx="8" className="fill-brand-600" />
        <path d="M9 21.5 14 11l4 7 2.5-4 2.5 7.5" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {!compact && <span className={light ? 'text-[15px] font-semibold tracking-tight text-white' : 'text-[15px] font-semibold tracking-tight text-zinc-900'}>Internship Finder</span>}
    </span>
  );
}
