import { LogOut } from 'lucide-react'

import { AddDocumentButton } from '@/components/AddDocumentButton'
import { UserAvatar } from '@/components/auth/UserAvatar'
import { Brand } from '@/components/layout/Brand'
import { SideLink } from '@/components/layout/nav-link'
import { StorageMeter } from '@/components/layout/StorageMeter'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { NAV_ITEMS } from '@/lib/constants'
import { getUserDisplayName, getUserEmail } from '@/lib/user'

/** Desktop navigation rail. Below `lg` the bottom tab bar takes over. */
export function Sidebar() {
  const { user, signOut, isSigningOut } = useAuth()
  const email = getUserEmail(user)

  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-border bg-surface lg:flex">
      <div className="flex h-16 shrink-0 items-center px-5">
        <Brand />
      </div>
      <div className="px-4 pt-1">
        <AddDocumentButton block />
      </div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-4 py-5">
        <ul className="space-y-1">
          {NAV_ITEMS.map((item) => <li key={item.to}><SideLink item={item} /></li>)}
        </ul>
      </nav>
      <StorageMeter className="shrink-0 px-7 pb-4" />
      <div className="flex shrink-0 items-center gap-3 border-t border-border py-3 pr-3 pl-5">
        <UserAvatar user={user} className="size-8" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.8125rem] font-medium text-foreground">{getUserDisplayName(user) ?? 'Signed in'}</p>
          {email && email !== getUserDisplayName(user) ? <p className="truncate text-xs text-subtle-foreground" title={email}>{email}</p> : null}
        </div>
        <Button variant="ghost" size="icon-sm" onClick={() => void signOut()} disabled={isSigningOut} aria-busy={isSigningOut} title="Sign out">
          <LogOut aria-hidden="true" />
          <span className="sr-only">{isSigningOut ? 'Signing out…' : 'Sign out'}</span>
        </Button>
      </div>
    </aside>
  )
}
