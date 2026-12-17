import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Expiry-reminder preferences, one row per user in `notification_preferences`.
 * The reminders themselves are emailed by the `expiry-reminders` Edge Function.
 */

export type NotificationPreferences = {
  reminders_enabled: boolean
  remind_days: number[]
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  reminders_enabled: true,
  remind_days: [30, 7, 1],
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

export async function getNotificationPreferences(
  supabase: SupabaseClient,
  userId: string,
): Promise<NotificationPreferences> {
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('reminders_enabled, remind_days')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  return (data as NotificationPreferences | null) ?? DEFAULT_NOTIFICATION_PREFERENCES
}

export async function saveNotificationPreferences(
  supabase: SupabaseClient,
  userId: string,
  preferences: NotificationPreferences,
): Promise<NotificationPreferences> {
  const { data, error } = await supabase
    .from('notification_preferences')
    .upsert({ user_id: userId, ...preferences }, { onConflict: 'user_id' })
    .select('reminders_enabled, remind_days')
    .single()

  if (error) throw error
  return data as NotificationPreferences
}
