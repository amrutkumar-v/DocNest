import { Bell } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu'
import { useAction, useNotifications } from '@/hooks/useVault'
import { cn, formatDate } from '@/lib/utils'
import { markNotificationsRead } from '@/lib/vault'

/** Reminders that have gone out, newest first. */
export function NotificationBell() {
  const { data = [] } = useNotifications()
  const { run: markRead } = useAction(markNotificationsRead)
  const navigate = useNavigate()
  const unread = data.filter((item) => !item.read_at)

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell aria-hidden="true" />
          {unread.length ? (
            <span aria-hidden="true" className="absolute top-1.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[0.625rem] leading-none font-semibold text-white dark:text-background">
              {unread.length > 9 ? '9+' : unread.length}
            </span>
          ) : null}
          <span className="sr-only">{unread.length ? `Notifications, ${unread.length} unread` : 'Notifications'}</span>
        </Button>
      </MenuTrigger>
      <MenuContent className="w-80 max-w-[calc(100vw-1.5rem)]">
        <p className="px-2.5 py-2 text-[0.8125rem] font-semibold">Notifications</p>
        {data.length ? (
          <>
            {data.slice(0, 12).map((item) => (
              <MenuItem
                key={item.id}
                className="items-start"
                onSelect={() => {
                  if (!item.read_at) void markRead([item.id])
                  void navigate(item.document_id ? `/documents/${item.document_id}` : '/reminders')
                }}
              >
                <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', item.read_at ? 'bg-transparent' : item.type === 'overdue' ? 'bg-destructive' : 'bg-brand')} />
                <span className="min-w-0">
                  <span className={cn('block', !item.read_at && 'font-medium')}>
                    {item.title}
                    {!item.read_at ? <span className="sr-only"> (unread)</span> : null}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{item.body} {formatDate(item.created_at)}</span>
                </span>
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem disabled={!unread.length} onSelect={() => void markRead(unread.map((item) => item.id))}>Mark all as read</MenuItem>
          </>
        ) : (
          <p className="px-2.5 pt-1 pb-3 text-[0.8125rem] text-muted-foreground">Nothing yet. Expiry dates and reminders show up here when they are due.</p>
        )}
      </MenuContent>
    </Menu>
  )
}
