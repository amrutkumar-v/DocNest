import { Navigate, Outlet, useLocation } from 'react-router-dom'

import { AuthLoadingScreen } from '@/components/auth/AuthLoadingScreen'
import { MfaChallenge } from '@/components/auth/MfaChallenge'
import { SupabaseConfigNotice } from '@/components/auth/SupabaseConfigNotice'
import { useAuth } from '@/hooks/useAuth'

/**
 * Gate for every authenticated route.
 *
 * Order matters:
 *  1. unconfigured  -> explain, never redirect into a login that cannot work
 *  2. still loading -> hold back protected content so nothing flashes
 *  3. signed out    -> go to /login, remembering where the user was heading
 *  4. second factor -> ask for it. The database refuses this session anyway;
 *                      the screen only explains why.
 */
export function RequireAuth() {
  const { isConfigured, missingEnvVars, isLoading, user, mfaRequired } = useAuth()
  const location = useLocation()

  if (!isConfigured) return <SupabaseConfigNotice missingEnvVars={missingEnvVars} />
  if (isLoading) return <AuthLoadingScreen />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (mfaRequired) return <MfaChallenge />

  return <Outlet />
}
