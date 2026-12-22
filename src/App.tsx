import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

import { RedirectIfAuthenticated } from '@/components/auth/RedirectIfAuthenticated'
import { RequireAuth } from '@/components/auth/RequireAuth'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { AppShell } from '@/components/layout/AppShell'
import { AuthProvider } from '@/context/AuthProvider'
import { DataProvider } from '@/context/DataProvider'
import { ThemeProvider } from '@/context/ThemeProvider'
import { ToastProvider } from '@/context/ToastProvider'
import { UploadProvider } from '@/context/UploadProvider'
import Dashboard from '@/pages/Dashboard'
import Login from '@/pages/Login'

// Secondary routes are split into their own chunks.
const Documents = lazy(() => import('@/pages/Documents'))
const DocumentWorkspace = lazy(() => import('@/pages/DocumentWorkspace'))
const Reminders = lazy(() => import('@/pages/Reminders'))
const SharedLinks = lazy(() => import('@/pages/SharedLinks'))
const Activity = lazy(() => import('@/pages/Activity'))
const Trash = lazy(() => import('@/pages/Trash'))
const PublicShare = lazy(() => import('@/pages/PublicShare'))
const ResetPassword = lazy(() => import('@/pages/ResetPassword'))
const Categories = lazy(() => import('@/pages/Categories'))
const Settings = lazy(() => import('@/pages/Settings'))
const NotFound = lazy(() => import('@/pages/NotFound'))

/**
 * Route table.
 *
 * `/login` is public (and redirects signed-in users to the dashboard), and so
 * is `/s`, where shared links lead. Everything else sits behind `RequireAuth`.
 *
 * Exported separately from `App` so tests can supply their own router.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <RedirectIfAuthenticated>
            <Login />
          </RedirectIfAuthenticated>
        }
      />

      <Route path="/s" element={<Suspense fallback={null}><PublicShare /></Suspense>} />

      <Route element={<RequireAuth />}>
        <Route path="/reset-password" element={<Suspense fallback={null}><ResetPassword /></Suspense>} />
        <Route element={<AppShell />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/documents/:id" element={<DocumentWorkspace />} />
          <Route path="/reminders" element={<Reminders />} />
          <Route path="/shared" element={<SharedLinks />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/trash" element={<Trash />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ErrorBoundary>
          <AuthProvider>
            <DataProvider>
              <ToastProvider>
                <UploadProvider>
                  <AppRoutes />
                </UploadProvider>
              </ToastProvider>
            </DataProvider>
          </AuthProvider>
        </ErrorBoundary>
      </ThemeProvider>
    </BrowserRouter>
  )
}
