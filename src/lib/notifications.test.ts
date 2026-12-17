import { describe, expect, it } from 'vitest'

import { REMINDER_SCHEDULES, scheduleIdFor } from '@/lib/notifications'

describe('scheduleIdFor', () => {
  it('matches a stored schedule regardless of order', () => {
    expect(scheduleIdFor([1, 30, 7])).toBe('30-7-1')
    expect(scheduleIdFor([7, 1])).toBe('7-1')
  })

  it('falls back to the default schedule for unknown values', () => {
    expect(scheduleIdFor([45])).toBe(REMINDER_SCHEDULES[0].id)
  })
})
