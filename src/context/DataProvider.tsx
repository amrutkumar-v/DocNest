import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useMemo, type ReactNode } from 'react'

import { useAuth } from '@/hooks/useAuth'

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 20_000,
        // A refusal will not change by asking again; a hiccup might.
        retry: (count, error) => count < 2 && !(error as { code?: string }).code,
      },
    },
  })
}

/**
 * Server data cache, held in memory only.
 *
 * Every account gets a cache of its own, so nothing fetched for one user can
 * appear for the next person who signs in on the same device.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- a new user needs a new cache
  const client = useMemo(createQueryClient, [userId])
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
