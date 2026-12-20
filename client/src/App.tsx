import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './hooks/useAuth';
import { AppShell } from './components/layout/AppShell';
import { ErrorState, Spinner } from './components/ui';

const Landing = lazy(() => import('./pages/Landing'));
const Login = lazy(() => import('./pages/auth/Login'));
const Register = lazy(() => import('./pages/auth/Register'));
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const CvUpload = lazy(() => import('./pages/CvUpload'));
const CvAnalysis = lazy(() => import('./pages/CvAnalysis'));
const Preferences = lazy(() => import('./pages/Preferences'));
const SearchStart = lazy(() => import('./pages/SearchStart'));
const SearchProgress = lazy(() => import('./pages/SearchProgress'));
const Results = lazy(() => import('./pages/Results'));
const JobDetails = lazy(() => import('./pages/JobDetails'));
const Saved = lazy(() => import('./pages/Saved'));
const Applications = lazy(() => import('./pages/Applications'));
const SearchHistory = lazy(() => import('./pages/SearchHistory'));
const ReportGenerator = lazy(() => import('./pages/ReportGenerator'));
const ReportHistory = lazy(() => import('./pages/ReportHistory'));
const Settings = lazy(() => import('./pages/Settings'));
const Sources = lazy(() => import('./pages/Sources'));
const ImportJob = lazy(() => import('./pages/ImportJob'));

function FullPageSpinner() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Spinner />
    </div>
  );
}

function SessionCheckFailed() {
  const { error, retry } = useAuth();
  return (
    <div className="mx-auto max-w-lg px-4 py-24">
      <ErrorState title="Could not reach Internship Finder" error={error} onRetry={retry} />
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  const { user, loading, error } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageSpinner />;
  // Server or network down: say so, instead of pretending the user is logged out.
  if (error) return <SessionCheckFailed />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <AppShell>{children}</AppShell>;
}

/** Login and register: once signed in, go where the user was heading (or the dashboard). */
function PublicOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={(loc.state as { from?: string } | null)?.from ?? '/dashboard'} replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
        <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
        <Route path="/cv" element={<Protected><CvUpload /></Protected>} />
        <Route path="/cv/analysis" element={<Protected><CvAnalysis /></Protected>} />
        <Route path="/preferences" element={<Protected><Preferences /></Protected>} />
        <Route path="/search" element={<Protected><SearchStart /></Protected>} />
        <Route path="/search/:id" element={<Protected><SearchProgress /></Protected>} />
        <Route path="/results" element={<Protected><Results /></Protected>} />
        <Route path="/jobs/:id" element={<Protected><JobDetails /></Protected>} />
        <Route path="/saved" element={<Protected><Saved /></Protected>} />
        <Route path="/applications" element={<Protected><Applications /></Protected>} />
        <Route path="/history" element={<Protected><SearchHistory /></Protected>} />
        <Route path="/reports" element={<Protected><ReportGenerator /></Protected>} />
        <Route path="/reports/history" element={<Protected><ReportHistory /></Protected>} />
        <Route path="/sources" element={<Protected><Sources /></Protected>} />
        <Route path="/import" element={<Protected><ImportJob /></Protected>} />
        <Route path="/settings" element={<Protected><Settings /></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
