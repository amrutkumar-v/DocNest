import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'

import { AuthLoadingScreen } from '@/components/auth/AuthLoadingScreen'
import { useAuth } from '@/hooks/useAuth'

/**
 * Gate for public pages that must not be shown to signed-in users.
 *
 * When Supabase is unconfigured the child renders anyway, so the login page
 * can display its own configuration notice instead of a redirect loop.
 */
export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { isConfigured, isLoading, user } = useAuth()
  const from = (useLocation().state as { from?: string } | null)?.from

  if (!isConfigured) return <>{children}</>
  if (isLoading) return <AuthLoadingScreen />
  if (user) return <Navigate to={from ?? '/dashboard'} replace />

  return <>{children}</>
}
