import { useMutation, useQueryClient } from '@tanstack/react-query'

import { InlineAlert } from '@/components/InlineAlert'
import { SettingsRow } from '@/components/SettingsRow'
import { SettingsSection } from '@/components/SettingsSection'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/useAuth'
import { useToast } from '@/hooks/useToast'
import { usePreferences } from '@/hooks/useVault'
import { describeError } from '@/lib/db'
import { SettingsSectionIcons } from '@/lib/icons'
import { DEFAULT_NOTIFICATION_PREFERENCES, deviceTimezone, REMINDER_SCHEDULES, saveNotificationPreferences, scheduleIdFor, type NotificationPreferences } from '@/lib/notifications'
import { getUserEmail } from '@/lib/user'

const ZONES: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []

/** When and how reminders reach the user. Each change saves at once. */
export function NotificationSettings() {
  const { user } = useAuth()
  const { notify } = useToast()
  const client = useQueryClient()
  const { data, isPending, isError } = usePreferences()
  const preferences = data ?? DEFAULT_NOTIFICATION_PREFERENCES
  const zone = preferences.timezone ?? deviceTimezone()
  const { mutate, isPending: saving } = useMutation({
    mutationFn: (patch: Partial<NotificationPreferences>) => saveNotificationPreferences(user!.id, { ...preferences, timezone: zone, ...patch }),
    onSuccess: (saved) => client.setQueryData(['preferences'], saved),
    onError: (cause) => notify({ tone: 'error', title: describeError(cause, 'The setting could not be saved.') }),
  })
  // Without a successful load, saving one switch would overwrite the others.
  const locked = isPending || isError || saving || !user
  const off = locked || !preferences.reminders_enabled

  return (
    <SettingsSection icon={SettingsSectionIcons.notifications} title="Notifications" description="Stay ahead of documents that are about to expire.">
      {isError ? <div className="px-5 py-4"><InlineAlert>Your reminder settings could not be loaded. Reload the page to change them.</InlineAlert></div> : null}
      <SettingsRow label="Expiry reminders" description="Notify me before a document expires." control={<Switch label="Expiry reminders" checked={preferences.reminders_enabled} disabled={locked} onCheckedChange={(reminders_enabled) => mutate({ reminders_enabled })} />} />
      <SettingsRow
        label="Reminder schedule" description="Applies to every document without its own schedule."
        control={(
          <Select aria-label="Reminder schedule" className="w-full" value={scheduleIdFor(preferences.remind_days)} disabled={off} onChange={(event) => mutate({ remind_days: [...REMINDER_SCHEDULES.find((s) => s.id === event.target.value)!.days] })}>
            {REMINDER_SCHEDULES.map((schedule) => <option key={schedule.id} value={schedule.id}>{schedule.label}</option>)}
          </Select>
        )}
      />
      <SettingsRow label="Overdue documents" description="Tell me once more when a document has expired." control={<Switch label="Overdue documents" checked={preferences.overdue_enabled} disabled={off} onCheckedChange={(overdue_enabled) => mutate({ overdue_enabled })} />} />
      <SettingsRow label="Email" description={`Also send reminders to ${getUserEmail(user) ?? 'your sign-in address'}. They always appear in the app.`} control={<Switch label="Email reminders" checked={preferences.email_enabled} disabled={locked} onCheckedChange={(email_enabled) => mutate({ email_enabled })} />} />
      <SettingsRow
        label="Delivery time" description="Reminders for expiry dates arrive at this hour."
        control={(
          <Select aria-label="Delivery time" className="w-full" value={preferences.delivery_hour} disabled={off} onChange={(event) => mutate({ delivery_hour: Number(event.target.value) })}>
            {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</option>)}
          </Select>
        )}
      />
      <SettingsRow
        label="Time zone" description="Used for every reminder, wherever you are."
        control={(
          <Select aria-label="Time zone" className="w-full" value={zone} disabled={locked} onChange={(event) => mutate({ timezone: event.target.value })}>
            {[...new Set([zone, deviceTimezone(), 'UTC', ...ZONES])].map((name) => <option key={name} value={name}>{name.replaceAll('_', ' ')}</option>)}
          </Select>
        )}
      />
    </SettingsSection>
  )
}
