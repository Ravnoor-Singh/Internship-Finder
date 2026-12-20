import {
  Children,
  cloneElement,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, type LinkProps } from 'react-router-dom';
import clsx from 'clsx';
import { AlertTriangle, ChevronDown, Eye, EyeOff, Loader2, RotateCw, X } from 'lucide-react';
import { scoreTone, safeHref } from '../../lib/format';
import { errorMessage } from '../../lib/api';

/* ---------- Buttons ---------- */
export type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle' | 'dark';
export type Size = 'sm' | 'md' | 'lg';

export const buttonClass = (variant: Variant = 'primary', size: Size = 'md', className?: string) => clsx('btn', `btn-${size}`, `btn-${variant}`, className);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)} {...rest}>
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

/** A router link that looks like a button. */
export function LinkButton({ variant = 'primary', size = 'md', icon, className, children, ...rest }: LinkProps & { variant?: Variant; size?: Size; icon?: ReactNode }) {
  return (
    <Link className={buttonClass(variant, size, className)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}

/** An external link (new tab, no referrer leaks, only http(s) targets) that looks like a button. */
export function ExternalButton({ href, variant = 'primary', size = 'md', icon, className, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string; variant?: Variant; size?: Size; icon?: ReactNode }) {
  const safe = safeHref(href);
  if (!safe) return null;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className={buttonClass(variant, size, className)} {...rest}>
      {children}
      {icon}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/* ---------- Form fields ---------- */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={clsx('input', className)} {...rest} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={clsx('input min-h-24', className)} {...rest} />;
});
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={clsx('input pr-8', className)} {...rest}>
      {children}
    </select>
  );
});

/** Password input with a show/hide control. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>>(function PasswordInput({ className, ...rest }, ref) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input ref={ref} type={show ? 'text' : 'password'} className={clsx('input pr-10', className)} {...rest} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Hide password' : 'Show password'}
        aria-pressed={show}
        className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center rounded-r-lg text-zinc-500 hover:text-zinc-800"
      >
        {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  );
});

const CONTROLS = new Set<unknown>([Input, Textarea, Select, PasswordInput]);

/**
 * Label, hint and error around one control. When the child is one of our
 * inputs the label is linked to it (for, aria-describedby, aria-invalid);
 * anything else is announced as a labelled group.
 */
export function Field({ label, hint, error, children, className }: { label?: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  const auto = useId();
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<Record<string, unknown>>) : null;
  const control = only && CONTROLS.has(only.type) ? only : null;
  const id = (control?.props.id as string | undefined) ?? `f${auto}`;
  const noteId = `${id}-note`;
  const note = error ? <p id={noteId} className="error-text">{error}</p> : hint ? <p id={noteId} className="hint">{hint}</p> : null;
  if (control) {
    return (
      <div className={className}>
        {label && <label htmlFor={id} className="label">{label}</label>}
        {cloneElement(control, { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': note ? noteId : undefined })}
        {note}
      </div>
    );
  }
  return (
    <div className={className} role={label ? 'group' : undefined} aria-labelledby={label ? `${id}-label` : undefined} aria-describedby={note ? noteId : undefined}>
      {label && <span id={`${id}-label`} className="label">{label}</span>}
      {children}
      {note}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={clsx('flex items-start justify-between gap-4 py-1', disabled && 'opacity-60')}>
      <label htmlFor={id} className="cursor-pointer">
        <span className="block text-sm font-medium text-zinc-800">{label}</span>
        {description && <span className="block text-xs text-zinc-500">{description}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={clsx('relative mt-0.5 h-5 w-9 shrink-0 cursor-pointer rounded-full transition disabled:cursor-not-allowed', checked ? 'bg-brand-600' : 'bg-zinc-300')}
      >
        <span className={clsx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
      </button>
    </div>
  );
}

/** Multi-select pill group. */
export function ChoiceChips<T extends string>({ options, value, onChange }: { options: { value: T; label: string; count?: number }[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={clsx(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium transition',
              on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-zinc-300 bg-white text-zinc-700 hover:border-zinc-400',
            )}
          >
            {o.label}
            {o.count !== undefined && <span className={clsx('tabular-nums', on ? 'text-brand-600' : 'text-zinc-400')}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Free-text tag input with suggestions. */
export function TagInput({ value, onChange, suggestions = [], placeholder, max = 30, label }: { value: string[]; onChange: (v: string[]) => void; suggestions?: string[]; placeholder?: string; max?: number; label?: string }) {
  const [text, setText] = useState('');
  const add = (t: string) => {
    const v = t.trim();
    if (!v || value.some((x) => x.toLowerCase() === v.toLowerCase()) || value.length >= max) return;
    onChange([...value, v]);
    setText('');
  };
  const rest = suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()));
  return (
    <div>
      <div className="input flex min-h-10 flex-wrap items-center gap-1.5 py-1.5 focus-within:border-brand-500 focus-within:ring-3 focus-within:ring-brand-100">
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-md bg-zinc-100 py-0.5 pr-1 pl-2 text-[13px] text-zinc-800">
            {t}
            <button type="button" aria-label={`Remove ${t}`} className="cursor-pointer rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800" onClick={() => onChange(value.filter((x) => x !== t))}>
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <input
          value={text}
          aria-label={label ?? placeholder ?? 'Add an item'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => add(text)}
          placeholder={value.length ? '' : placeholder}
          className="min-w-32 flex-1 border-0 bg-transparent p-0.5 text-sm outline-none placeholder:text-zinc-400"
        />
      </div>
      <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
        <span>Press Enter or comma to add.</span>
        <span className="tabular-nums">
          {value.length}/{max}
        </span>
      </div>
      {rest.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {rest.slice(0, 14).map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="cursor-pointer rounded-md border border-dashed border-zinc-300 px-2 py-0.5 text-xs text-zinc-600 hover:border-brand-500 hover:text-brand-700">
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Display ---------- */
export function Card({ className, children, as: As = 'div' }: { className?: string; children: ReactNode; as?: 'div' | 'section' | 'article' | 'aside' }) {
  return <As className={clsx('card', className)}>{children}</As>;
}

export type BadgeTone = 'neutral' | 'brand' | 'green' | 'amber' | 'red' | 'blue' | 'outline';
const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-zinc-100 text-zinc-700 ring-zinc-200',
  brand: 'bg-brand-50 text-brand-800 ring-brand-200',
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-900 ring-amber-200',
  red: 'bg-red-50 text-red-800 ring-red-200',
  blue: 'bg-sky-50 text-sky-800 ring-sky-200',
  outline: 'bg-white text-zinc-600 ring-zinc-300',
};
export function Badge({ tone = 'neutral', children, className, icon }: { tone?: BadgeTone; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', TONES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function ScoreRing({ score, size = 52, label }: { score: number; size?: number; label?: string }) {
  const stroke = size >= 64 ? 5 : 4;
  const r = size / 2 - stroke;
  const c = 2 * Math.PI * r;
  const tone = scoreTone(score);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label ?? `${score}% match`}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="fill-none stroke-zinc-100" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} className={clsx('fill-none transition-[stroke-dashoffset] duration-500', tone.ring)} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} />
      </svg>
      <span className={clsx('absolute inset-0 flex items-center justify-center font-semibold tabular-nums', size >= 64 ? 'text-base' : 'text-[13px]', tone.text)}>{score}%</span>
    </div>
  );
}

export function ProgressBar({ value, className, tone = 'brand', label }: { value: number; className?: string; tone?: 'brand' | 'green' | 'amber' | 'red'; label?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  const bar = { brand: 'bg-brand-600', green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500' }[tone];
  return (
    <div className={clsx('h-1.5 overflow-hidden rounded-full bg-zinc-100', className)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label}>
      <div className={clsx('h-full rounded-full transition-[width] duration-500', bar)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={clsx('animate-pulse rounded-md bg-zinc-200/70', className)} />;
}

/** Loading placeholder for a whole page, announced once to screen readers. */
export function PageSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <div className="grid gap-4 pt-2">
        {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-32" />)}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, description, action, className }: { icon: ReactNode; title: string; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={clsx('card flex flex-col items-center px-6 py-12 text-center', className)}>
      <div className="mb-4 flex size-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600" aria-hidden>
        {icon}
      </div>
      <h3 className="text-[15px] font-semibold text-zinc-900">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-zinc-500">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** Shown when a request failed: what happened, and a way to try again. Never a blank page. */
export function ErrorState({ error, onRetry, title = 'Could not load this', compact }: { error: unknown; onRetry?: () => void; title?: string; compact?: boolean }) {
  return (
    <div role="alert" className={clsx('card flex flex-col items-center text-center', compact ? 'px-4 py-6' : 'px-6 py-12')}>
      <div className="mb-3 flex size-11 items-center justify-center rounded-xl bg-red-50 text-red-600" aria-hidden>
        <AlertTriangle className="size-5" />
      </div>
      <h3 className="text-[15px] font-semibold text-zinc-900">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-zinc-600">{errorMessage(error)}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-4" icon={<RotateCw className="size-4" aria-hidden />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** An inline notice: info, success, warning or error. */
export function Notice({ tone = 'info', title, children, icon, action, className }: { tone?: 'info' | 'success' | 'warning' | 'error'; title?: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode; className?: string }) {
  const styles = {
    info: 'border-brand-200 bg-brand-50/60 text-brand-950',
    success: 'border-emerald-200 bg-emerald-50/70 text-emerald-950',
    warning: 'border-amber-200 bg-amber-50/70 text-amber-950',
    error: 'border-red-200 bg-red-50/70 text-red-950',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={clsx('flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center', styles, className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon && <span className="mt-0.5 shrink-0" aria-hidden>{icon}</span>}
        <div className="min-w-0 text-sm">
          {title && <p className="font-semibold">{title}</p>}
          {children && <div className={clsx(title && 'mt-0.5', 'opacity-90')}>{children}</div>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5">{eyebrow}</div>}
        <h1 className="text-[22px] font-semibold tracking-tight text-zinc-900 sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-zinc-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ title, description, right, as: As = 'h2' }: { title: ReactNode; description?: ReactNode; right?: ReactNode; as?: 'h2' | 'h3' }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div className="min-w-0">
        <As className="text-[15px] font-semibold text-zinc-900">{title}</As>
        {description && <p className="mt-0.5 text-[13px] text-zinc-500">{description}</p>}
      </div>
      {right}
    </div>
  );
}

export function StatCard({ label, value, sub, icon, to, tone = 'neutral' }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode; to?: string; tone?: 'neutral' | 'brand' }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-zinc-500">{label}</p>
        {icon && <span className={clsx('flex size-7 items-center justify-center rounded-lg', tone === 'brand' ? 'bg-brand-50 text-brand-600' : 'bg-zinc-100 text-zinc-500')} aria-hidden>{icon}</span>}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-zinc-500">{sub}</p>}
    </>
  );
  return to ? (
    <Link to={to} className="card block p-4 transition hover:border-zinc-300 hover:shadow-raised">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

/** A collapsible section (progressive disclosure). */
export function Disclosure({ title, description, defaultOpen = false, children, badge }: { title: string; description?: string; defaultOpen?: boolean; children: ReactNode; badge?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="card">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-xl px-5 py-4 text-left hover:bg-zinc-50/60">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-zinc-900">
            {title}
            {badge}
          </span>
          {description && <span className="mt-0.5 block text-[13px] text-zinc-500">{description}</span>}
        </span>
        <ChevronDown className={clsx('size-4 shrink-0 text-zinc-500 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="border-t border-zinc-100 px-5 py-5">
        {children}
      </div>
    </section>
  );
}

/* ---------- Overlays: modal dialog and side drawer ---------- */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Moves focus into the panel, keeps Tab inside it, closes on Escape, locks page scroll, and restores focus on close. */
function useDialog(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = panel.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === 'Tab' && node) {
        const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        if (!items.length) return;
        const [a, b] = [items[0], items[items.length - 1]];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          b.focus();
        } else if (!e.shiftKey && document.activeElement === b) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);
  return panel;
}

export function Modal({ open, onClose, title, description, children, footer, wide }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const panel = useDialog(open, onClose);
  const id = useId();
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-desc` : undefined}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        className={clsx('animate-slide-up flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-pop outline-none sm:rounded-2xl', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}
      >
        <div className="flex items-start justify-between gap-4 border-b border-zinc-100 px-5 py-4">
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="text-[15px] font-semibold text-zinc-900">{title}</h2>
            {description && <p id={`${id}-desc`} className="mt-0.5 text-[13px] text-zinc-500">{description}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 cursor-pointer rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-zinc-100 bg-zinc-50/60 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A side sheet: the mobile navigation and the mobile filter panel. */
export function Drawer({ open, onClose, title, children, footer, side = 'left', hideTitle }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; side?: 'left' | 'right'; hideTitle?: boolean }) {
  const panel = useDialog(open, onClose);
  const id = useId();
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-[2px]" onMouseDown={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        className={clsx(
          'absolute inset-y-0 flex w-[min(22rem,88vw)] flex-col bg-white shadow-pop outline-none',
          side === 'left' ? 'animate-slide-in left-0' : 'animate-fade-in right-0',
        )}
      >
        <div className={clsx('flex items-center justify-between border-b border-zinc-100 px-4 py-3', hideTitle && 'sr-only')}>
          <h2 id={`${id}-title`} className="text-[15px] font-semibold text-zinc-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="cursor-pointer rounded-md p-1 text-zinc-500 hover:bg-zinc-100">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="border-t border-zinc-100 px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Asks before a destructive action. */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = 'Delete', loading, tone = 'danger' }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; description: ReactNode; confirmLabel?: string; loading?: boolean; tone?: 'danger' | 'primary' }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={tone} loading={loading} onClick={onConfirm} data-autofocus>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm text-zinc-600">{description}</div>
    </Modal>
  );
}

/** Segmented tabs (WAI-ARIA tabs pattern: arrow keys move between tabs). */
export function Tabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[]; label?: string }) {
  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next.value);
    (e.currentTarget.parentElement?.querySelector(`[data-tab="${next.value}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-100/70 p-0.5">
      {tabs.map((t, i) => {
        const active = value === t.value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            data-tab={t.value}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={(e) => onKey(e, i)}
            onClick={() => onChange(t.value)}
            className={clsx('cursor-pointer rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition', active ? 'bg-white text-zinc-900 shadow-card' : 'text-zinc-600 hover:text-zinc-900')}
          >
            {t.label}
            {t.count !== undefined && <span className={clsx('ml-1.5 tabular-nums', active ? 'text-zinc-500' : 'text-zinc-400')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <span role="status" className="inline-flex">
      <Loader2 className={clsx('size-5 animate-spin text-zinc-400', className)} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function CompanyLogo({ name, src, size = 40 }: { name: string; src?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const initials = name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  const safe = safeHref(src);
  if (safe && !failed) {
    return <img src={safe} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="shrink-0 rounded-lg border border-zinc-200 bg-white object-contain" style={{ width: size, height: size }} />;
  }
  return (
    <div aria-hidden className="flex shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold" style={{ width: size, height: size, background: `hsl(${hue} 70% 95%)`, color: `hsl(${hue} 45% 32%)` }}>
      {initials}
    </div>
  );
}
