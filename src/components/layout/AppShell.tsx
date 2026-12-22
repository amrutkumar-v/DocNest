import { Suspense, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'

import { ErrorBoundary } from '@/components/ErrorBoundary'
import { CommandPalette } from '@/components/layout/CommandPalette'
import { MobileNav } from '@/components/layout/MobileNav'
import { OfflineBanner } from '@/components/layout/OfflineBanner'
import { ShortcutsDialog } from '@/components/layout/ShortcutsDialog'
import { Sidebar } from '@/components/layout/Sidebar'
import { TopBar } from '@/components/layout/TopBar'
import { useUploads } from '@/context/upload-context'
import { useShortcuts } from '@/hooks/useShortcuts'

/** Application shell: desktop rail, top bar, mobile tab bar, one content column. */
export function AppShell() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { openUpload } = useUploads()
  const [searching, setSearching] = useState(false)
  const [helping, setHelping] = useState(false)
  const go = (to: string) => () => void navigate(to)

  useShortcuts({
    'mod+k': () => setSearching(true),
    u: () => openUpload(),
    '?': () => setHelping(true),
    'g h': go('/dashboard'),
    'g d': go('/documents'),
    'g r': go('/reminders'),
    'g s': go('/settings'),
  })

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-popover focus:ring-2 focus:ring-brand"
      >
        Skip to content
      </a>

      <Sidebar />

      <div className="flex min-h-dvh flex-col lg:pl-60">
        <OfflineBanner />
        <TopBar onSearch={() => setSearching(true)} />
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-28 outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-16">
          {/* Remounting on pathname change gives each page a soft entrance. */}
          <div key={pathname} className="animate-enter">
            <ErrorBoundary>
              <Suspense fallback={<p role="status" className="py-16 text-center text-sm text-muted-foreground">Loading…</p>}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      <MobileNav />
      <CommandPalette open={searching} onOpenChange={setSearching} onUpload={() => openUpload()} />
      <ShortcutsDialog open={helping} onOpenChange={setHelping} />
    </div>
  )
}
