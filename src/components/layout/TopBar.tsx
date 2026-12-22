import { Search } from 'lucide-react'
import { Link } from 'react-router-dom'

import { AddDocumentButton } from '@/components/AddDocumentButton'
import { Brand } from '@/components/layout/Brand'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { Button } from '@/components/ui/button'

const MODIFIER = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/** Search, notifications and, on small screens, the brand and upload button. */
export function TopBar({ onSearch }: { onSearch: () => void }) {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-lg">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-2 px-4 sm:px-6 lg:px-8">
        <Link to="/dashboard" aria-label="Dashboard" className="lg:hidden"><Brand /></Link>
        <button
          type="button"
          onClick={onSearch}
          className="hidden h-10 w-full max-w-md items-center gap-2.5 rounded-control border border-border bg-surface px-3 text-sm text-subtle-foreground shadow-xs transition-colors duration-[140ms] hover:border-border-strong lg:flex"
        >
          <Search aria-hidden="true" className="size-4" />
          <span className="flex-1 text-left">Search everything</span>
          <kbd className="rounded border border-border bg-surface-muted px-1.5 py-0.5 font-sans text-2xs text-muted-foreground">{MODIFIER} K</kbd>
        </button>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={onSearch} className="lg:hidden">
            <Search aria-hidden="true" />
            <span className="sr-only">Search everything</span>
          </Button>
          <NotificationBell />
          <AddDocumentButton size="icon" className="ml-1 lg:hidden" />
        </div>
      </div>
    </header>
  )
}
