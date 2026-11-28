import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell,
  Bookmark,
  BriefcaseBusiness,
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
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { api } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import type { NotificationItem } from '../../lib/types';
import { Logo } from './Logo';

const NAV: { section: string; items: { to: string; label: string; icon: typeof Search; end?: boolean }[] }[] = [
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
      { to: '/applications', label: 'My applications', icon: BriefcaseBusiness },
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

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-5">
      {NAV.map((g) => (
        <div key={g.section}>
          <p className="mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">{g.section}</p>
          <div className="flex flex-col gap-0.5">
            {g.items.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium transition',
                    isActive ? 'bg-white text-zinc-900 shadow-card ring-1 ring-zinc-200' : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900',
                  )
                }
              >
                <it.icon className="size-4 shrink-0 opacity-80" />
                {it.label}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => (await api.get<{ items: NotificationItem[]; unread: number }>('/notifications')).data,
    refetchInterval: 60_000,
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const unread = q.data?.unread ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} aria-label="Notifications" className="relative cursor-pointer rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] leading-4 font-semibold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="animate-fade-in absolute right-0 z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button onClick={() => readAll.mutate()} className="cursor-pointer text-xs font-medium text-brand-700 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {!q.data?.items.length && <p className="px-4 py-8 text-center text-sm text-zinc-500">No notifications yet.</p>}
            {q.data?.items.map((n) => (
              <button
                key={n._id}
                onClick={() => {
                  setOpen(false);
                  if (!n.read) api.patch(`/notifications/${n._id}/read`).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
                  if (n.link) nav(n.link);
                }}
                className="flex w-full cursor-pointer gap-3 border-b border-zinc-50 px-4 py-3 text-left hover:bg-zinc-50"
              >
                <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-brand-500')} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-zinc-900">{n.title}</span>
                  {n.body && <span className="block text-xs text-zinc-500">{n.body}</span>}
                  <span className="mt-0.5 block text-[11px] text-zinc-400">{timeAgo(n.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => setMobileOpen(false), [loc.pathname]);

  const footer = (
    <div className="mt-auto flex flex-col gap-0.5 border-t border-zinc-200/80 pt-3">
      <NavLink to="/sources" className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium', isActive ? 'bg-white text-zinc-900 shadow-card ring-1 ring-zinc-200' : 'text-zinc-600 hover:bg-zinc-200/50')}>
        <Plug className="size-4 opacity-80" /> Job sources
      </NavLink>
      <NavLink to="/settings" className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium', isActive ? 'bg-white text-zinc-900 shadow-card ring-1 ring-zinc-200' : 'text-zinc-600 hover:bg-zinc-200/50')}>
        <Settings className="size-4 opacity-80" /> Settings
      </NavLink>
      <div className="mt-2 flex items-center gap-2.5 rounded-lg px-2.5 py-2">
        <div className="flex size-7 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{user?.name?.[0]?.toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-zinc-900">{user?.name}</p>
          <p className="truncate text-[11px] text-zinc-500">{user?.email}</p>
        </div>
        <button
          aria-label="Log out"
          title="Log out"
          onClick={async () => {
            await logout();
            nav('/login');
          }}
          className="cursor-pointer rounded-md p-1.5 text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900"
        >
          <LogOut className="size-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-6 border-r border-zinc-200/80 bg-zinc-100/60 px-3 py-4 lg:flex">
        <Link to="/dashboard" className="px-2.5">
          <Logo />
        </Link>
        <div className="flex-1 overflow-y-auto">
          <NavItems />
        </div>
        {footer}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-zinc-950/30" onClick={() => setMobileOpen(false)} />
          <aside className="animate-fade-in absolute inset-y-0 left-0 flex w-72 flex-col gap-6 overflow-y-auto bg-zinc-50 px-3 py-4 shadow-pop">
            <div className="flex items-center justify-between px-2.5">
              <Logo />
              <button aria-label="Close menu" onClick={() => setMobileOpen(false)} className="cursor-pointer rounded-md p-1.5 hover:bg-zinc-200">
                <X className="size-4" />
              </button>
            </div>
            <NavItems onNavigate={() => setMobileOpen(false)} />
            {footer}
          </aside>
        </div>
      )}

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-zinc-200/80 bg-zinc-50/85 px-4 backdrop-blur sm:px-6">
          <button aria-label="Open menu" onClick={() => setMobileOpen(true)} className="cursor-pointer rounded-md p-1.5 text-zinc-600 hover:bg-zinc-200 lg:hidden">
            <Menu className="size-5" />
          </button>
          <Link to="/dashboard" className="lg:hidden">
            <Logo compact />
          </Link>
          <div className="flex-1" />
          <Link to="/search" className="hidden h-8 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-[13px] font-medium text-white shadow-card hover:bg-brand-700 sm:inline-flex">
            <Search className="size-3.5" /> Search internships
          </Link>
          <Notifications />
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
