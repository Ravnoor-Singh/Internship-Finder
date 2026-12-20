import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell,
  Bookmark,
  BriefcaseBusiness,
  CheckCheck,
  FileDown,
  FileText,
  History,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  Plug,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { api } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import type { NotificationItem } from '../../lib/types';
import { Drawer, LinkButton } from '../ui';
import { Logo } from './Logo';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Discover',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/search', label: 'New search', icon: Search, end: true },
      { to: '/results', label: 'Internships', icon: BriefcaseBusiness },
      { to: '/history', label: 'Search history', icon: History },
    ],
  },
  {
    section: 'Profile',
    items: [
      { to: '/cv', label: 'CV', icon: FileText, end: true },
      { to: '/cv/analysis', label: 'CV analysis', icon: Sparkles },
      { to: '/preferences', label: 'Preferences', icon: SlidersHorizontal },
    ],
  },
  {
    section: 'Track',
    items: [
      { to: '/saved', label: 'Saved', icon: Bookmark },
      { to: '/applications', label: 'Applications', icon: BriefcaseBusiness },
      { to: '/import', label: 'Import a job', icon: Link2 },
    ],
  },
  {
    section: 'Reports',
    items: [
      { to: '/reports', label: 'PDF report', icon: FileDown, end: true },
      { to: '/reports/history', label: 'Report history', icon: History },
    ],
  },
];

const FOOTER_NAV: NavItem[] = [
  { to: '/sources', label: 'Job sources', icon: Plug },
  { to: '/settings', label: 'Settings', icon: Settings },
];

/** Tab titles per route, so browser history and screen readers announce where the user is. */
const TITLES: [RegExp, string][] = [
  [/^\/dashboard/, 'Dashboard'],
  [/^\/search\/./, 'Search progress'],
  [/^\/search/, 'New search'],
  [/^\/results/, 'Internships'],
  [/^\/jobs\//, 'Internship details'],
  [/^\/history/, 'Search history'],
  [/^\/cv\/analysis/, 'CV analysis'],
  [/^\/cv/, 'Your CV'],
  [/^\/preferences/, 'Preferences'],
  [/^\/saved/, 'Saved internships'],
  [/^\/applications/, 'Applications'],
  [/^\/import/, 'Import a job'],
  [/^\/reports\/history/, 'Report history'],
  [/^\/reports/, 'PDF report'],
  [/^\/sources/, 'Job sources'],
  [/^\/settings/, 'Settings'],
];

const navClass = ({ isActive }: { isActive: boolean }) =>
  clsx(
    'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium transition',
    isActive ? 'bg-white text-zinc-900 shadow-card ring-1 ring-zinc-200' : 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900',
  );

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {NAV.map((g) => (
        <div key={g.section}>
          <p className="eyebrow mb-1 px-2.5 text-zinc-400">{g.section}</p>
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => (
              <li key={it.to}>
                <NavLink to={it.to} end={it.end} onClick={onNavigate} className={navClass}>
                  {({ isActive }) => (
                    <>
                      <it.icon className={clsx('size-4 shrink-0', isActive ? 'text-brand-600' : 'opacity-70')} aria-hidden />
                      {it.label}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  return (
    <div className="mt-auto flex flex-col gap-0.5 border-t border-zinc-200/80 pt-3">
      {FOOTER_NAV.map((it) => (
        <NavLink key={it.to} to={it.to} onClick={onNavigate} className={navClass}>
          <it.icon className="size-4 opacity-70" aria-hidden /> {it.label}
        </NavLink>
      ))}
      <div className="mt-2 flex items-center gap-2.5 rounded-lg px-2.5 py-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-800" aria-hidden>
          {user?.name?.[0]?.toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-zinc-900">{user?.name}</p>
          <p className="truncate text-[11px] text-zinc-500">{user?.email}</p>
        </div>
        <button
          type="button"
          aria-label="Log out"
          title="Log out"
          onClick={async () => {
            await logout();
            nav('/login');
          }}
          className="cursor-pointer rounded-md p-1.5 text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900"
        >
          <LogOut className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => (await api.get<{ items: NotificationItem[]; unread: number }>('/notifications')).data,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const unread = q.data?.unread ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative cursor-pointer rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
      >
        <Bell className="size-[18px]" aria-hidden />
        {unread > 0 && (
          <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] leading-4 font-semibold text-white" aria-hidden>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="animate-fade-in absolute right-0 z-40 mt-2 w-[min(23rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={() => readAll.mutate()} className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                <CheckCheck className="size-3.5" aria-hidden /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {q.isError && <p className="px-4 py-6 text-center text-sm text-zinc-500">Notifications could not be loaded.</p>}
            {q.data && !q.data.items.length && (
              <div className="px-4 py-10 text-center">
                <Bell className="mx-auto size-6 text-zinc-300" aria-hidden />
                <p className="mt-2 text-sm text-zinc-500">You are all caught up.</p>
                <p className="text-xs text-zinc-400">Finished searches, strong new matches and reminders appear here.</p>
              </div>
            )}
            <ul>
              {q.data?.items.map((n) => (
                <li key={n._id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      if (!n.read) api.patch(`/notifications/${n._id}/read`).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
                      if (n.link) nav(n.link);
                    }}
                    className={clsx('flex w-full cursor-pointer gap-3 border-b border-zinc-50 px-4 py-3 text-left hover:bg-zinc-50', !n.read && 'bg-brand-50/30')}
                  >
                    <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-brand-500')} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium text-zinc-900">
                        {!n.read && <span className="sr-only">Unread: </span>}
                        {n.title}
                      </span>
                      {n.body && <span className="block text-xs text-zinc-500">{n.body}</span>}
                      <span className="mt-0.5 block text-[11px] text-zinc-400">{timeAgo(n.createdAt)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    setMobileOpen(false);
    const title = TITLES.find(([re]) => re.test(loc.pathname))?.[1];
    document.title = title ? `${title} · Internship Finder` : 'Internship Finder';
  }, [loc.pathname]);

  return (
    <div className="min-h-screen">
      <a href="#main" className="skip-link">Skip to content</a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-6 border-r border-zinc-200/80 bg-zinc-100/60 px-3 py-4 lg:flex">
        <Link to="/dashboard" className="rounded-lg px-2.5" aria-label="Internship Finder, dashboard">
          <Logo />
        </Link>
        <div className="-mx-1 flex-1 overflow-y-auto px-1">
          <NavItems />
        </div>
        <SidebarFooter />
      </aside>

      {/* Mobile navigation */}
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu" hideTitle>
        <div className="flex min-h-full flex-col gap-6 bg-zinc-50 px-3 py-4">
          <div className="px-2.5">
            <Logo />
          </div>
          <NavItems onNavigate={() => setMobileOpen(false)} />
          <SidebarFooter onNavigate={() => setMobileOpen(false)} />
        </div>
      </Drawer>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-zinc-200/80 bg-zinc-50/85 px-4 backdrop-blur sm:px-6">
          <button type="button" aria-label="Open menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen(true)} className="-ml-1 cursor-pointer rounded-md p-1.5 text-zinc-600 hover:bg-zinc-200 lg:hidden">
            <Menu className="size-5" aria-hidden />
          </button>
          <Link to="/dashboard" className="lg:hidden" aria-label="Internship Finder, dashboard">
            <Logo compact />
          </Link>
          <div className="flex-1" />
          <LinkButton to="/search" size="sm" icon={<Search className="size-3.5" aria-hidden />} className="hidden sm:inline-flex">
            Search internships
          </LinkButton>
          <Notifications />
        </header>
        <main id="main" ref={main} tabIndex={-1} className="mx-auto max-w-6xl px-4 py-6 outline-none sm:px-6 sm:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
