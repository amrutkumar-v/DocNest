import { describe, expect, it } from 'vitest'

import { classify, detectExpiry, extractDates } from '@shared/text-analysis'
import { SET_A, SET_B, SET_C, type Paper } from '../../tests/fixtures/unseen-papers'

function measure(set: Paper[]) {
  const result = { category: 0, expiry: 0, wrongDates: [] as string[] }
  for (const paper of set) {
    const pages = [{ n: 1, text: paper.text }]
    const expiry = detectExpiry(extractDates(pages))?.iso ?? null
    if (paper.categories.includes(classify(pages).category)) result.category += 1
    if (expiry === paper.expiry) result.expiry += 1
    else if (expiry) result.wrongDates.push(paper.name)
  }
  return result
}

describe('papers the rules were not written for', () => {
  it.each([['A', SET_A], ['B', SET_B]])('set %s stays right after its corrections', (_, set) => {
    expect(measure(set)).toEqual({ category: set.length, expiry: set.length, wrongDates: [] })
  })

  // Measured once: 22 of 34 categories, 30 of 34 dates, no wrong date.
  it('set C does not get worse, and no date is made up', () => {
    const result = measure(SET_C)
    expect(result.wrongDates).toEqual([])
    expect(result.expiry).toBeGreaterThanOrEqual(30)
    expect(result.category).toBeGreaterThanOrEqual(22)
  })
})
