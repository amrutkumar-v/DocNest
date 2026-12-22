import { NavLink } from 'react-router-dom'

import type { NavItem } from '@/lib/constants'
import { NAV_ICONS } from '@/lib/icons'
import { cn } from '@/lib/utils'

/** One destination in the sidebar or the mobile menu. */
export function SideLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const Icon = NAV_ICONS[item.icon]
  return (
    <NavLink
      to={item.to}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'group flex items-center gap-3 rounded-control px-3 py-2 text-sm font-medium transition-colors duration-[140ms]',
          isActive ? 'bg-brand-subtle text-brand-subtle-foreground' : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden="true" className={cn('size-[1.125rem] shrink-0', isActive ? 'text-brand' : 'text-subtle-foreground group-hover:text-foreground')} />
          {item.label}
        </>
      )}
    </NavLink>
  )
}
