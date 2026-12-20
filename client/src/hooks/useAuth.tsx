import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { AxiosError } from 'axios';
import { toast } from 'sonner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { User } from '../lib/types';

interface MeResponse {
  user: User;
  onboarding: { hasResume: boolean; hasRoles: boolean; hasSearched: boolean };
}

interface AuthCtx {
  user: User | null;
  onboarding: MeResponse['onboarding'] | null;
  loading: boolean;
  /** The session check itself failed (server or network down), as opposed to "not logged in". */
  error: unknown;
  retry: () => void;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return (await api.get<MeResponse>('/auth/me')).data;
      } catch (e: unknown) {
        if ((e as { response?: { status?: number } }).response?.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
  /**
   * Signs the user out in the client: first "no user" (the route guards leave the private
   * pages, which unmount their queries), then the cached private data is dropped. In the
   * other order the open page would refetch with no session and flash an error.
   */
  const forgetSession = () => {
    qc.setQueryData(['me'], null);
    queueMicrotask(() => qc.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' }));
  };

  // A 401 from any protected request means the session ended (expired, logged out elsewhere,
  // password changed): forget the user so the route guard sends them to the login page.
  useEffect(() => {
    const id = api.interceptors.response.use(undefined, (err: unknown) => {
      if (err instanceof AxiosError && err.response?.status === 401 && !String(err.config?.url ?? '').startsWith('/auth/') && qc.getQueryData(['me'])) {
        forgetSession();
        toast.error('Your session has ended. Please log in again.', { id: 'session-ended' });
      }
      return Promise.reject(err);
    });
    return () => api.interceptors.response.eject(id);
  }, [qc]);

  const value: AuthCtx = {
    user: me.data?.user ?? null,
    onboarding: me.data?.onboarding ?? null,
    loading: me.isLoading,
    error: me.isError ? me.error : null,
    retry: () => void me.refetch(),
    refresh: () => qc.invalidateQueries({ queryKey: ['me'] }),
    logout: async () => {
      await api.post('/auth/logout').catch(() => undefined);
      forgetSession();
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside provider');
  return c;
}
