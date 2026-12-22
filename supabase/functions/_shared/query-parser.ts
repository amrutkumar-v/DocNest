import type { Category } from './text-analysis.ts'

/**
 * Turns "insurance papers expiring next month" into filters plus keywords.
 *
 * Rule based and deliberately modest: a phrase it does not recognise stays in
 * the keyword search, and `understood` tells the user exactly what was applied.
 */

export type ParsedQuery = {
  text: string
  category?: Category
  fileType?: 'pdf' | 'image' | 'text'
  expiry?: 'none' | 'expired' | 'soon' | 'valid'
  expiresFrom?: string
  expiresTo?: string
  addedFrom?: string
  addedTo?: string
  favorite?: boolean
  tags?: string[]
  sort?: 'newest' | 'oldest' | 'expiry' | 'largest'
  understood: string[]
}

const CATEGORY_WORDS: [RegExp, Category][] = [
  [/\b(identity|id) (documents?|docs?|papers?|files?)\b|\bidentity\b/i, 'Identity'],
  [/\b(vehicle|car|bike) (documents?|docs?|papers?|files?)\b|\bvehicle\b/i, 'Vehicle'],
  [/\b(education(al)?|school|college|university) (documents?|docs?|papers?|files?)\b|\beducation\b/i, 'Education'],
  [/\b(financ(e|ial)|bank|tax) (documents?|docs?|papers?|files?)\b|\bfinance\b/i, 'Finance'],
  [/\b(medical|health) (documents?|docs?|papers?|records?|files?|reports?)\b|\bmedical\b/i, 'Medical'],
  [/\binsurance( (documents?|docs?|papers?|policies|policy|files?))?\b/i, 'Insurance'],
  [/\bpersonal (documents?|docs?|papers?|files?)\b/i, 'Personal'],
]

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const endOf = (d: Date) => new Date(d.getTime() - 1)
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 }
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, twelve: 12 }
const PERIOD = String.raw`(?:(this|next|last|past|previous)\s+(week|month|year)|(?:in|within|over)?\s*(?:the\s+)?(next|last|past)\s+(\d+|a|one|two|three|four|five|six|twelve)\s+(day|week|month|year)s?|(?:in|within)\s+(\d+|a|an|one|two|three|four|five|six|twelve)\s+(day|week|month|year)s?|(today|tomorrow|yesterday)|in\s+(${MONTH_NAMES.join('|')})(?:\s+(20\d{2}))?|in\s+(20\d{2}))`

function periodToRange(m: RegExpExecArray, offset: number, now: Date, direction: 1 | -1): [Date, Date] {
  const g = (i: number) => m[offset + i]?.toLowerCase()
  const today = startOfDay(now)
  if (g(1)) {
    const shift = g(1) === 'this' ? 0 : g(1) === 'next' ? 1 : -1
    if (g(2) === 'week') {
      const monday = addDays(today, -((today.getDay() + 6) % 7) + shift * 7)
      return [monday, endOf(addDays(monday, 7))]
    }
    if (g(2) === 'month') {
      return [new Date(today.getFullYear(), today.getMonth() + shift, 1), endOf(new Date(today.getFullYear(), today.getMonth() + shift + 1, 1))]
    }
    return [new Date(today.getFullYear() + shift, 0, 1), endOf(new Date(today.getFullYear() + shift + 1, 0, 1))]
  }
  if (g(3)) {
    const days = (NUMBER_WORDS[g(4)!] ?? Number(g(4))) * UNIT_DAYS[g(5)!]
    return g(3) === 'next' ? [today, endOf(addDays(today, days + 1))] : [addDays(today, -days), endOf(addDays(today, 1))]
  }
  if (g(6)) {
    const days = (NUMBER_WORDS[g(6)!] ?? Number(g(6))) * UNIT_DAYS[g(7)!]
    return direction === 1 ? [today, endOf(addDays(today, days + 1))] : [addDays(today, -days), endOf(addDays(today, 1))]
  }
  if (g(8)) {
    const day = addDays(today, g(8) === 'today' ? 0 : g(8) === 'tomorrow' ? 1 : -1)
    return [day, endOf(addDays(day, 1))]
  }
  if (g(9)) {
    const month = MONTH_NAMES.indexOf(g(9)!)
    let year = g(10) ? Number(g(10)) : today.getFullYear()
    if (!g(10) && direction === 1 && month < today.getMonth()) year += 1
    if (!g(10) && direction === -1 && month > today.getMonth()) year -= 1
    return [new Date(year, month, 1), endOf(new Date(year, month + 1, 1))]
  }
  const year = Number(g(11))
  return [new Date(year, 0, 1), endOf(new Date(year + 1, 0, 1))]
}

export function parseQuery(input: string, now: Date = new Date()): ParsedQuery {
  let rest = ` ${input.trim()} `
  const result: ParsedQuery = { text: '', understood: [] }
  const take = (pattern: RegExp, apply: (m: RegExpExecArray) => string | void) => {
    const match = pattern.exec(rest)
    if (!match) return
    const label = apply(match)
    if (label) result.understood.push(label)
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`
  }

  take(/(?:^|\s)#([\p{L}\p{N}_-]+)/u, (m) => {
    result.tags = [m[1].toLowerCase()]
    return `Tag: ${m[1].toLowerCase()}`
  })

  take(new RegExp(String.raw`\b(?:that\s+|which\s+)?(?:will\s+)?(?:are\s+|is\s+)?(expir\w*|due(?:\s+for\s+renewal)?|renew\w*|run(?:ning)?\s+out)\s+${PERIOD}`, 'i'), (m) => {
    const past = /expired/i.test(m[1])
    const [from, to] = periodToRange(m, 1, now, past ? -1 : 1)
    result.expiresFrom = from.toISOString()
    result.expiresTo = to.toISOString()
    result.sort = 'expiry'
    return `${past ? 'Expired' : 'Expires'} ${from.toLocaleDateString('en-GB')} – ${to.toLocaleDateString('en-GB')}`
  })
  if (!result.expiresFrom) {
    take(/\b(?:never expir\w*|(?:no|without(?: an?)?) (?:expiry|expiration)(?: date)?)\b/i, () => {
      result.expiry = 'none'
      return 'No expiry date'
    })
    if (!result.expiry) take(/\b(?:that (?:have|are) )?(?:already )?(?:expired|overdue|out of date)\b/i, () => {
      result.expiry = 'expired'
      return 'Expired'
    })
    if (!result.expiry) take(/\b(?:that (?:are|will) )?(?:expir(?:ing|es?) soon|about to expire|(?:need(?:s|ing)?|due for) renewal)\b/i, () => {
      result.expiry = 'soon'
      result.sort = 'expiry'
      return 'Expiring within 30 days'
    })
  }

  take(new RegExp(String.raw`\b(?:that\s+)?(?:i\s+)?(added|uploaded|saved|stored)\s+${PERIOD}`, 'i'), (m) => {
    const [from, to] = periodToRange(m, 1, now, -1)
    result.addedFrom = from.toISOString()
    result.addedTo = to.toISOString()
    return `Added ${from.toLocaleDateString('en-GB')} – ${to.toLocaleDateString('en-GB')}`
  })
  take(/\b(?:my )?(?:favou?rites?|starred)\b/i, () => {
    result.favorite = true
    return 'Favourites'
  })
  take(/\bpdfs?\b/i, () => {
    result.fileType = 'pdf'
    return 'PDF files'
  })
  if (!result.fileType) take(/\b(?:images?|photos?|pictures?|scans?)\b/i, () => {
    result.fileType = 'image'
    return 'Images'
  })
  take(/\b(?:largest|biggest)\b/i, () => {
    result.sort = 'largest'
    return 'Largest first'
  })
  for (const [pattern, category] of CATEGORY_WORDS) {
    if (result.category) break
    take(pattern, () => {
      result.category = category
      return `Category: ${category}`
    })
  }

  // Once a filter was understood, the sentence around it is just phrasing.
  if (result.understood.length) {
    rest = rest.replace(/\b(find|show|list|get|search|for|me|all|any|my|the|of|that|which|are|is|with|documents?|docs?|files?|papers?|everything|what|do|i|have|please|give|and|in|from)\b/gi, ' ')
  } else {
    rest = rest.replace(/^\s*(?:please\s+)?(?:find|show|list|get|search)(?:\s+(?:me|for|all|my|the))*\s+/i, ' ')
  }
  result.text = rest.replace(/[?!.,]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim()
  return result
}
