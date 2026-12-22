import { db } from '@/lib/db'

/**
 * Reminder preferences, one row per user in `notification_preferences`.
 * Reminders are generated in the database; see phase 8 of the migrations.
 */

export type NotificationPreferences = {
  reminders_enabled: boolean
  remind_days: number[]
  overdue_enabled: boolean
  email_enabled: boolean
  timezone: string | null
  /** Hour of the day, in `timezone`, at which reminders go out. */
  delivery_hour: number
}

export const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  reminders_enabled: true,
  remind_days: [30, 7, 1],
  overdue_enabled: true,
  email_enabled: true,
  timezone: null,
  delivery_hour: 9,
}

/** The schedules offered in Settings, keyed by a stable id. */
export const REMINDER_SCHEDULES = [
  { id: '30-7-1', label: '30, 7 and 1 day before', days: [30, 7, 1] },
  { id: '60-30-7', label: '60, 30 and 7 days before', days: [60, 30, 7] },
  { id: '90-30-7-1', label: '90, 30, 7 and 1 day before', days: [90, 30, 7, 1] },
  { id: '7-1', label: '7 and 1 day before', days: [7, 1] },
  { id: '1', label: '1 day before', days: [1] },
] as const

export function scheduleIdFor(days: readonly number[]): string {
  const key = [...days].sort((a, b) => b - a).join('-')
  return REMINDER_SCHEDULES.find((s) => s.days.join('-') === key)?.id ?? REMINDER_SCHEDULES[0].id
}

const COLUMNS = 'reminders_enabled, remind_days, overdue_enabled, email_enabled, timezone, delivery_hour'

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const { data, error } = await db().from('notification_preferences').select(COLUMNS).maybeSingle()
  if (error) throw error
  return (data as NotificationPreferences | null) ?? DEFAULT_NOTIFICATION_PREFERENCES
}

export async function saveNotificationPreferences(userId: string, preferences: NotificationPreferences): Promise<NotificationPreferences> {
  const { data, error } = await db()
    .from('notification_preferences')
    .upsert({ user_id: userId, ...preferences }, { onConflict: 'user_id' })
    .select(COLUMNS)
    .single()
  if (error) throw error
  return data as NotificationPreferences
}
