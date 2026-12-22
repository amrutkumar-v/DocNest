import { Ellipsis } from 'lucide-react'
import { useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'

import { SideLink } from '@/components/layout/nav-link'
import { StorageMeter } from '@/components/layout/StorageMeter'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { NAV_ITEMS } from '@/lib/constants'
import { NAV_ICONS } from '@/lib/icons'
import { cn } from '@/lib/utils'

const TABS = NAV_ITEMS.slice(0, 3)
const MORE = NAV_ITEMS.slice(3)

const tabClass = (active: boolean) =>
  cn(
    'flex h-16 w-full flex-col items-center justify-center gap-1 px-1 text-[0.6875rem] font-medium transition-colors duration-[140ms]',
    active ? 'text-brand' : 'text-muted-foreground hover:text-foreground',
  )

/** Bottom tab bar for small screens; the rest sits one tap away under "More". */
export function MobileNav() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/90 backdrop-blur-lg lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {TABS.map((item) => {
          const Icon = NAV_ICONS[item.icon]
          return (
            <li key={item.to}>
              <NavLink to={item.to} className={({ isActive }) => tabClass(isActive)}>
                <Icon aria-hidden="true" className="size-5" />
                {item.label}
              </NavLink>
            </li>
          )
        })}
        <li>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger className={tabClass(MORE.some((item) => pathname.startsWith(item.to)))}>
              <Ellipsis aria-hidden="true" className="size-5" />
              More
            </DialogTrigger>
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle>More</DialogTitle>
                <DialogDescription className="sr-only">Other parts of DocNest</DialogDescription>
              </DialogHeader>
              <ul className="space-y-1">
                {MORE.map((item) => <li key={item.to}><SideLink item={item} onNavigate={() => setOpen(false)} /></li>)}
              </ul>
              <StorageMeter />
            </DialogContent>
          </Dialog>
        </li>
      </ul>
    </nav>
  )
}
