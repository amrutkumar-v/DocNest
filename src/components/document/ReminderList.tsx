import { Bell, Check, Ellipsis, Pencil, Repeat, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { ReminderDialog, type ReminderDraft } from '@/components/document/ReminderDialog'
import { EmptyState } from '@/components/EmptyState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { useAction } from '@/hooks/useVault'
import { cn } from '@/lib/utils'
import { completeReminder, deleteReminder, reopenReminder, type Reminder } from '@/lib/vault'

const REPEATS: Record<string, [string, string]> = { daily: ['Daily', 'days'], weekly: ['Weekly', 'weeks'], monthly: ['Monthly', 'months'], yearly: ['Yearly', 'years'] }

export const isOverdue = (reminder: Reminder, now = new Date()) =>
  reminder.status === 'active' && new Date(`${reminder.due_date}T${reminder.due_time}`) < now

const dayLabel = (day: string) => {
  const date = new Date(`${day}T12:00:00`)
  return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function ReminderList({ reminders, linkDocuments = true }: { reminders: Reminder[]; linkDocuments?: boolean }) {
  const [editing, setEditing] = useState<ReminderDraft | null>(null)
  const { run: complete, busy } = useAction(completeReminder, {
    success: (next) => (next.status === 'active' ? { title: `Done. Next one is ${dayLabel(next.due_date)}` } : { title: 'Reminder completed' }),
  })
  const { run: reopen } = useAction(reopenReminder, { success: 'Reminder is active again' })
  const { run: remove } = useAction(deleteReminder, { success: 'Reminder deleted' })

  return (
    <>
      <ul className="divide-y divide-border">
        {reminders.map((reminder) => {
          const overdue = isOverdue(reminder)
          const done = reminder.status === 'completed'
          const repeat = REPEATS[reminder.recurrence]
          return (
            <li key={reminder.id} className="flex items-center gap-3 px-4 py-3">
              <Button
                size="icon-sm" variant="secondary" disabled={busy} className={cn('rounded-full', done && 'bg-success-subtle text-success')}
                onClick={() => void (done ? reopen(reminder.id) : complete(reminder.id))}
              >
                {done ? <RotateCcw aria-hidden="true" /> : <Check aria-hidden="true" />}
                <span className="sr-only">{done ? 'Reopen' : 'Complete'} {reminder.title}</span>
              </Button>
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-medium break-words', done && 'text-muted-foreground line-through')}>{reminder.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span className={cn(overdue && 'font-medium text-destructive')}>{overdue ? 'Overdue since ' : ''}{dayLabel(reminder.due_date)}, {reminder.due_time.slice(0, 5)}</span>
                  {repeat ? <span className="inline-flex items-center gap-1"><Repeat aria-hidden="true" className="size-3" />{reminder.recurrence_interval === 1 ? repeat[0] : `Every ${reminder.recurrence_interval} ${repeat[1]}`}</span> : null}
                  {linkDocuments && reminder.document_id ? <Link to={`/documents/${reminder.document_id}`} className="truncate hover:underline">{reminder.documents?.title}</Link> : null}
                </p>
                {reminder.notes ? <p className="mt-1 text-xs break-words text-muted-foreground">{reminder.notes}</p> : null}
              </div>
              {reminder.kind === 'renewal' ? <Badge tone="brand">Renewal</Badge> : null}
              <Menu>
                <MenuTrigger asChild><Button variant="ghost" size="icon-sm"><Ellipsis aria-hidden="true" /><span className="sr-only">Actions for {reminder.title}</span></Button></MenuTrigger>
                <MenuContent>
                  {!done ? <MenuItem onSelect={() => setEditing(reminder)}><Pencil aria-hidden="true" />Edit</MenuItem> : null}
                  <MenuItem tone="danger" onSelect={() => void remove(reminder.id)}><Trash2 aria-hidden="true" />Delete</MenuItem>
                </MenuContent>
              </Menu>
            </li>
          )
        })}
      </ul>
      {editing ? <ReminderDialog draft={editing} onClose={() => setEditing(null)} /> : null}
    </>
  )
}

export const NoReminders = ({ description }: { description: string }) => <EmptyState icon={Bell} title="No reminders" description={description} compact />
