import { describe, expect, it } from 'vitest'

import { classify, detectExpiry, extractDates } from '@shared/text-analysis'
import { FINAL_SET } from '../../tests/fixtures/final-papers'
import { HOLDOUT } from '../../tests/fixtures/holdout-papers'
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

  // Set C was first measured at 22 of 34 categories and 30 dates, then used for tuning.
  it('set C stays as tuned, and no date is made up', () => {
    const result = measure(SET_C)
    expect(result.wrongDates).toEqual([])
    expect(result.expiry).toBeGreaterThanOrEqual(33)
    expect(result.category).toBeGreaterThanOrEqual(33)
  })

  // Its wordings leaked into the rules, so its figures (42 and 45 of 45) flatter them.
  it('the holdout does not get worse, and no date is made up', () => {
    const result = measure(HOLDOUT)
    expect(result.wrongDates).toEqual([])
    expect(result.expiry).toBe(HOLDOUT.length)
    expect(result.category).toBeGreaterThanOrEqual(42)
  })

  // Written after the categories were frozen. First run: 21 of 35 categories, 30 dates,
  // no date made up. The plain date wordings it showed missing were then added.
  it('the fresh set does not get worse, and no date is made up', () => {
    const result = measure(FINAL_SET)
    expect(result.wrongDates).toEqual([])
    expect(result.expiry).toBeGreaterThanOrEqual(34)
    expect(result.category).toBeGreaterThanOrEqual(21)
  })
})
