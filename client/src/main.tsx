import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { Toaster } from 'sonner';
import '@fontsource-variable/inter';
import './index.css';
import { App } from './App';
import { AuthProvider } from './hooks/useAuth';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Data is fresh for 30 s: moving between pages does not refetch everything.
      staleTime: 30_000,
      // Retry once for network and server errors, never for 4xx answers (retrying cannot fix them).
      retry: (count, err) => !(err instanceof AxiosError && (err.response?.status ?? 0) >= 400 && (err.response?.status ?? 0) < 500) && count < 1,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
          <Toaster position="bottom-right" richColors closeButton />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
