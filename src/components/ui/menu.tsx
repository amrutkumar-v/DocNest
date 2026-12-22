import * as MenuPrimitive from '@radix-ui/react-dropdown-menu'
import type * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * Not modal: a modal menu locks the page while open, and that lock outlives the
 * menu when one of its items opens a dialog, leaving nothing clickable.
 */
function Menu(props: React.ComponentProps<typeof MenuPrimitive.Root>) {
  return <MenuPrimitive.Root modal={false} {...props} />
}
const MenuTrigger = MenuPrimitive.Trigger

function MenuContent({ className, sideOffset = 6, align = 'end', ...props }: React.ComponentProps<typeof MenuPrimitive.Content>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        collisionPadding={12}
        className={cn(
          'z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto rounded-control border border-border bg-surface p-1 shadow-popover',
          'data-[state=open]:animate-overlay-in',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  )
}

function MenuItem({ className, tone = 'default', ...props }: React.ComponentProps<typeof MenuPrimitive.Item> & { tone?: 'default' | 'danger' }) {
  return (
    <MenuPrimitive.Item
      className={cn(
        'flex min-h-9 cursor-default items-center gap-2.5 rounded-[0.4375rem] px-2.5 py-1.5 text-[0.8125rem] outline-none select-none',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
        tone === 'danger'
          ? 'text-destructive data-[highlighted]:bg-destructive-subtle'
          : 'text-foreground data-[highlighted]:bg-surface-muted [&_svg]:text-subtle-foreground',
        className,
      )}
      {...props}
    />
  )
}

function MenuSeparator() {
  return <MenuPrimitive.Separator className="my-1 h-px bg-border" />
}

export { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger }
