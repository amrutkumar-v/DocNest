/**
 * On-device document understanding.
 *
 * Plain functions over extracted text: no model download, no network, and the
 * same input always gives the same output. Everything returned is either quoted
 * from the document with its page number or labelled as a suggestion with a
 * confidence, so nothing here can invent content.
 */

export type Page = { n: number; text: string; ocr?: boolean }
export type Quote = { text: string; page: number }

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  ('a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its ' +
    'may me my no nor not of on or our shall she should so such than that the their them then there these they this those ' +
    'to under up was we were what when where which who whom why will with would you your about tell show give any').split(' '),
)

/** Light suffix stripping: enough to match "renewal" with "renew". */
export function stem(word: string): string {
  if (word.length <= 4 || /\d/.test(word)) return word
  return word
    .replace(/(ations?|ments?|ingly|edly)$/, '')
    .replace(/ies$/, 'y')
    .replace(/(als?|ings?|ed|es|s|ly|y|e)$/, '')
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (word) => !STOPWORDS.has(word) && (word.length > 1 || /\d/.test(word)),
  )
}

const stems = (text: string) => tokenize(text).map(stem)

const CONTINUES = /(?:[,;]|\b(?:of|the|and|or|to|for|by|in|a|an|with|from|on|at))$/i

/** Headings and "label: value" rows end with their line; wrapped prose does not. */
function separateRows(text: string): string {
  const lines = text.split(/\r?\n/)
  return lines
    .map((raw, i) => {
      const line = raw.trim()
      const next = lines[i + 1]?.trim() ?? ''
      const complete = /:\s*\S/.test(line) || line.split(/\s+/).length >= 3
      return line.length <= 60 && complete && !CONTINUES.test(line) && /^\p{Lu}/u.test(next) ? `${raw}\n` : raw
    })
    .join('\n')
}

export function splitSentences(pages: readonly Page[]): Quote[] {
  const out: Quote[] = []
  for (const page of pages) {
    for (const block of separateRows(page.text).split(/\n\s*\n|\r?\n(?=\s*(?:[-•*]|\d+[.)])\s)/)) {
      const flat = block.replace(/\s+/g, ' ').trim()
      if (!flat) continue
      // Splits after . ! ? before a capital, but not after "No." or an initial.
      const parts = flat.split(/(?<=[.!?])(?<!\b(?:No|Mr|Mrs|Ms|Dr|St|Ltd|Inc|vs|[A-Z])\.)\s+(?=["“(]?[A-Z0-9])/)
      for (const part of parts) if (part.trim()) out.push({ text: part.trim(), page: page.n })
    }
  }
  return out
}

export function fullText(pages: readonly Page[]): string {
  return pages.map((page) => page.text).join('\n')
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/** The most representative sentences, word for word, in reading order. */
export function summarize(pages: readonly Page[], maxSentences = 5): Quote[] {
  const sentences = splitSentences(pages)
    .map((sentence, order) => ({ ...sentence, order, terms: stems(sentence.text) }))
    .filter((s) => s.terms.length >= 4 && s.text.length <= 600)
  if (sentences.length <= maxSentences) return sentences.map(({ text, page }) => ({ text, page }))

  const frequency = new Map<string, number>()
  for (const s of sentences) for (const term of new Set(s.terms)) frequency.set(term, (frequency.get(term) ?? 0) + 1)

  const scored = sentences.map((s) => {
    const unique = [...new Set(s.terms)]
    const weight = unique.reduce((sum, term) => sum + Math.log(1 + (frequency.get(term) ?? 0)), 0)
    // Longer sentences collect more terms; damp that. Openings state purpose.
    const lead = s.order < 3 ? 1.35 : 1
    const facts = /\d/.test(s.text) ? 1.1 : 1
    return { ...s, unique: new Set(unique), score: (weight / Math.pow(unique.length + 6, 0.75)) * lead * facts }
  })

  const chosen: typeof scored = []
  const pool = [...scored].sort((a, b) => b.score - a.score)
  while (chosen.length < maxSentences && pool.length) {
    const next = pool.shift()!
    const repeats = chosen.some((c) => {
      const shared = [...next.unique].filter((term) => c.unique.has(term)).length
      return shared / Math.min(next.unique.size, c.unique.size) > 0.6
    })
    if (!repeats) chosen.push(next)
  }
  return chosen.sort((a, b) => a.order - b.order).map(({ text, page }) => ({ text, page }))
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export type DateKind = 'expiry' | 'renewal' | 'due' | 'issue' | 'birth' | 'other'

export type FoundDate = {
  /** Calendar date, `YYYY-MM-DD`. */
  iso: string
  raw: string
  page: number
  kind: DateKind
  /** 0–1. Never 1 unless a checksum in the document confirms it. */
  confidence: number
  snippet: string
  /** Day and month could be the other way round. */
  ambiguous?: boolean
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_PATTERN =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'

const KIND_PATTERNS: [DateKind, RegExp][] = [
  ['expiry', /expir\w*|valid\s*(?:un)?till?|valid\s*(?:to|thru|through|upto|up\s*to)|not\s*valid\s*after|paid\s*(?:up\s*to|until|till)|(?:good|coverage|cover|policy|warranty|guarantee)\s*(?:thru|through|until|till|up\s*to|ends?)|\b(?:use|best)\s*before\b|\blaps(?:es|ing)\s+(?:on|after)\b|end\s*date|period\s*to|\bends\b|\bend(?=\s*(?:on\b|[:\d]))|\bending\s*on\b|\bvalidity\b(?=\s*[:\d])|\bexp\b(?:\s*date)?|\bmatur(?:es|ity)\b|\bterminat(?:es|ion)\b|\bruns?\s*(?:until|till|to|through)\b|\bceas(?:es|ing)\b|\bin\s+force\s+(?:until|till|up\s*to|through)\b|\bactive\s+(?:until|till|through)\b/gi],
  ['renewal', /renew\w*|next\s*(?:service|inspection|test)(?:\s*(?:is\s*)?due)?/gi],
  ['due', /\bdue\b|payable\s*by|pay\s*by|deadline|last\s*date/gi],
  ['birth', /birth|\bd\.?o\.?b\b|\bborn\b/gi],
  ['issue', /issue\w*|(?<!\b(?:end|expir\w*|renew\w*|due|birth|last|maturity)\s*)\bdated?\b|start\w*|commenc\w*|effective|valid\s*from|\bfrom\b|registered|registration\s*date|invoice\s*date/gi],
]

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 100) year += year >= 70 ? 1900 : 2000
  if (year < 1900 || year > 2150 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCMonth() !== month - 1) return null
  return date.toISOString().slice(0, 10)
}

const monthIndex = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

type RawMatch = { iso: string; raw: string; index: number; ambiguous?: boolean; precise: boolean }

function findDates(text: string, dayFirst: boolean): RawMatch[] {
  const found: RawMatch[] = []
  const taken: [number, number][] = []
  const add = (match: RegExpExecArray, iso: string | null, extra: Partial<RawMatch> = {}) => {
    const end = match.index + match[0].length
    if (!iso || taken.some(([a, b]) => match.index < b && end > a)) return
    taken.push([match.index, end])
    found.push({ iso, raw: match[0].trim(), index: match.index, precise: true, ...extra })
  }
  const scan = (source: string, visit: (match: RegExpExecArray) => void) => {
    for (const match of text.matchAll(new RegExp(source, 'gi'))) visit(match as RegExpExecArray)
  }

  scan(String.raw`(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)`, (m) => add(m, isoDate(+m[1], +m[2], +m[3])))
  scan(String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*(?:of\s+)?${MONTH_PATTERN}[\s\-/.,']*(\d{4}|\d{2})(?!\d)`, (m) =>
    add(m, isoDate(+m[3], monthIndex(m[2]), +m[1])),
  )
  scan(String.raw`\b${MONTH_PATTERN}\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s+(\d{4})(?!\d)`, (m) =>
    add(m, isoDate(+m[3], monthIndex(m[1]), +m[2])),
  )
  scan(String.raw`(?<![\d/.-])(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?![\d/-])`, (m) => {
    const [a, b, year] = [+m[1], +m[3], +m[4]]
    if (a > 12) return add(m, isoDate(year, b, a))
    if (b > 12) return add(m, isoDate(year, a, b))
    add(m, dayFirst ? isoDate(year, b, a) : isoDate(year, a, b), { ambiguous: a !== b })
  })
  // Month and year only, as printed on cards: valid to the end of the month.
  scan(String.raw`(?<![\d/.-])(0[1-9]|1[0-2])\s*/\s*(20\d{2})(?![\d/])`, (m) =>
    add(m, isoDate(+m[2], +m[1], lastDay(+m[2], +m[1])), { precise: false }),
  )
  // Not after a number: "45 March 2027" is a misprint, not the month of March.
  scan(String.raw`(?<!\d(?:st|nd|rd|th)?[\s\-/.,]*)\b${MONTH_PATTERN}\.?\s+(20\d{2})(?!\d)`, (m) =>
    add(m, isoDate(+m[2], monthIndex(m[1]), lastDay(+m[2], monthIndex(m[1]))), { precise: false }),
  )
  return found.sort((a, b) => a.index - b.index)
}

/** Evidence elsewhere in the document about which way round dates are written. */
function inferDayFirst(text: string, fallback: boolean): { dayFirst: boolean; certain: boolean } {
  let day = 0
  let month = 0
  for (const m of text.matchAll(/(?<![\d/.-])(\d{1,2})([-/.])(\d{1,2})\2(?:\d{4}|\d{2})(?![\d/-])/g)) {
    if (+m[1] > 12 && +m[3] <= 12) day += 1
    if (+m[3] > 12 && +m[1] <= 12) month += 1
  }
  if (day && !month) return { dayFirst: true, certain: true }
  if (month && !day) return { dayFirst: false, certain: true }
  return { dayFirst: fallback, certain: false }
}

function contextKind(text: string, index: number, raw: string): { kind: DateKind; near: boolean } {
  const before = text.slice(Math.max(0, index - 70), index)
  // Words after the date count only on the same line.
  const after = text.slice(index + raw.length, index + raw.length + 25).split('\n')[0]
  let best: { kind: DateKind; distance: number } | null = null
  for (const [kind, pattern] of KIND_PATTERNS) {
    for (const match of before.matchAll(pattern)) {
      const distance = before.length - (match.index + match[0].length)
      if (!best || distance < best.distance) best = { kind, distance }
    }
  }
  if (best) return { kind: best.kind, near: best.distance <= 25 }
  for (const [kind, pattern] of KIND_PATTERNS) {
    if (new RegExp(pattern.source, 'i').test(after)) return { kind, near: false }
  }
  return { kind: 'other', near: false }
}

const RANGE_JOIN = /^\s*(?:(?:and\s*)?(?:up\s*to|upto|to|until|till|through|thru)|[-–—])\s*(?:midnight\s*(?:of|on)?\s*)?$/i
/** Periods that end something. A statement or salary period does not. */
const TERM = /(?:policy|insurance|risk|cover(?:age)?|validity|contract|lease|rental|tenancy|warranty|licen[cs]e|permit|subscription|membership|visa)\s*(?:period|term|dates?)|(?:period|term|duration)\s+of\s+(?:the\s+)?(?:insurance|cover(?:age)?|validity|contract|lease|tenancy|agreement|policy|stay)|\b(?:cover(?:age)?|policy|insurance|contract|lease|tenancy|membership|subscription|warranty|permit|licen[cs]e)\s+(?:runs|lasts|applies|is\s+in\s+force)|\bvalid(?:ity)?\b(?:\s*(?:from|period))?/i

/** The second half of "policy period: 1 March 2026 to 28 February 2027". */
function endsTerm(text: string, match: RawMatch, previous: RawMatch | undefined): boolean {
  if (!previous) return false
  const between = text.slice(previous.index + previous.raw.length, match.index)
  if (!RANGE_JOIN.test(between)) return false
  return /until|till/i.test(between) || TERM.test(text.slice(Math.max(0, previous.index - 60), previous.index))
}

/** The words around a match, without cutting any in half. */
function snippetAround(text: string, index: number, length: number): string {
  let before = text.slice(Math.max(0, index - 60), index)
  let after = text.slice(index + length, index + length + 30)
  if (index > 60) before = `…${before.replace(/^\S*\s+/, '')}`
  if (index + length + 30 < text.length) after = `${after.replace(/\s*\S*$/, '')}…`
  return (before + text.slice(index, index + length) + after).replace(/\s+/g, ' ').trim()
}

function mrzCheck(field: string, digit: string): boolean {
  let sum = 0
  Array.from(field).forEach((char, i) => {
    const value = char === '<' ? 0 : /\d/.test(char) ? +char : char.charCodeAt(0) - 55
    sum += value * [7, 3, 1][i % 3]
  })
  return String(sum % 10) === digit
}

/** Expiry and birth date from a passport's machine-readable zone, if its check digits agree. */
function mrzDates(page: Page): FoundDate[] {
  const out: FoundDate[] = []
  for (const line of page.text.toUpperCase().split(/\n/)) {
    const compact = line.replace(/\s/g, '')
    const m = /([A-Z0-9<]{9})(\d)([A-Z<]{3})(\d{6})(\d)([MFX<])(\d{6})(\d)/.exec(compact)
    if (!m || !mrzCheck(m[4], m[5]) || !mrzCheck(m[7], m[8])) continue
    const yy = (value: string) => +value.slice(0, 2)
    const expiry = isoDate(2000 + yy(m[7]), +m[7].slice(2, 4), +m[7].slice(4, 6))
    const birthYear = yy(m[4]) > new Date().getUTCFullYear() % 100 ? 1900 + yy(m[4]) : 2000 + yy(m[4])
    const birth = isoDate(birthYear, +m[4].slice(2, 4), +m[4].slice(4, 6))
    const snippet = 'Machine-readable zone, check digits match'
    if (expiry) out.push({ iso: expiry, raw: m[7], page: page.n, kind: 'expiry', confidence: 1, snippet })
    if (birth) out.push({ iso: birth, raw: m[4], page: page.n, kind: 'birth', confidence: 1, snippet })
  }
  return out
}

export function extractDates(pages: readonly Page[], options: { dayFirst?: boolean } = {}): FoundDate[] {
  const order = inferDayFirst(fullText(pages), options.dayFirst ?? true)
  const results: FoundDate[] = []
  for (const page of pages) {
    results.push(...mrzDates(page))
    const matches = findDates(page.text, order.dayFirst)
    for (const [i, match] of matches.entries()) {
      const { kind, near } = endsTerm(page.text, match, matches[i - 1])
        ? { kind: 'expiry' as const, near: true }
        : contextKind(page.text, match.index, match.raw)
      const ambiguous = Boolean(match.ambiguous && !order.certain)
      let confidence = kind === 'other' ? 0.3 : near ? 0.9 : 0.65
      if (ambiguous) confidence -= 0.3
      if (!match.precise) confidence -= 0.1
      if (page.ocr) confidence -= 0.1
      results.push({
        iso: match.iso,
        raw: match.raw,
        page: page.n,
        kind,
        confidence: Math.max(0.1, Math.round(confidence * 100) / 100),
        snippet: snippetAround(page.text, match.index, match.raw.length),
        ...(ambiguous ? { ambiguous } : {}),
      })
    }
  }
  const best = new Map<string, FoundDate>()
  for (const date of results) {
    const key = `${date.iso}|${date.kind}`
    const current = best.get(key)
    if (!current || date.confidence > current.confidence) best.set(key, date)
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence || a.iso.localeCompare(b.iso))
}

/** The date the document most likely runs out, or `null` when none is stated. */
export function detectExpiry(dates: readonly FoundDate[]): FoundDate | null {
  const candidates = dates.filter((date) => date.kind === 'expiry' || date.kind === 'renewal')
  if (!candidates.length) return null
  const rank = (date: FoundDate) => date.confidence + (date.kind === 'expiry' ? 0.05 : 0)
  return [...candidates].sort((a, b) => rank(b) - rank(a) || b.iso.localeCompare(a.iso))[0]
}

// ---------------------------------------------------------------------------
// Classification, titles and tags
// ---------------------------------------------------------------------------

export const CATEGORIES = ['Identity', 'Vehicle', 'Education', 'Finance', 'Medical', 'Insurance', 'Personal', 'Other'] as const
export type Category = (typeof CATEGORIES)[number]

/** Phrase → weight. Phrases that settle the question weigh most. */
const CATEGORY_TERMS: Record<Exclude<Category, 'Other'>, Record<string, number>> = {
  Identity: { passport: 5, 'driving licence': 5, "driver's license": 5, 'driver license': 5, 'identity card': 5, 'national id': 5, aadhaar: 6, 'pan card': 5, 'permanent account number': 5, visa: 3, nationality: 3, 'date of birth': 2, 'place of birth': 3, 'residence permit': 5, 'voter': 4, surname: 2, 'given names': 3, 'work permit': 5, 'employment pass': 5, immigration: 3, citizen: 3, citizenship: 4, 'deed poll': 5, naturalisation: 5, naturalization: 5, 'identification authority': 5, "learner's licence": 5, 'identity document': 5, biometric: 3 },
  Vehicle: { 'registration certificate': 4, chassis: 5, 'engine number': 5, 'engine no': 5, odometer: 4, vehicle: 3, 'number plate': 4, 'pollution under control': 5, 'emission test': 4, roadworthy: 4, 'mot test': 5, 'service record': 2, vin: 3, motor: 1, 'road tax': 5, 'registration no': 2, 'vehicle registration': 3, mileage: 4, tyre: 3, tyres: 3, motorcycle: 3, 'goods carriage': 3, bumper: 3, hatchback: 3, sedan: 3, 'two wheeler': 3, 'four wheeler': 3, diesel: 3, petrol: 2, garage: 2, hypothecation: 3 },
  Education: { transcript: 5, university: 3, degree: 3, diploma: 4, semester: 4, 'marks card': 5, gpa: 4, bachelor: 4, 'certificate of completion': 4, examination: 3, student: 3, school: 2, college: 2, course: 2, grade: 2, admission: 4, 'statement of marks': 5, education: 2, 'language proficiency': 4, 'test report form': 3, 'academic year': 4, tuition: 4, scholarship: 4, pupil: 4, teacher: 3, 'progress report': 3, timetable: 2, exam: 3, enrolment: 3, 'certificate of achievement': 4, training: 2, bonafide: 6, dissertation: 5, thesis: 4, certification: 3, 'roll no': 3, 'roll number': 3, cgpa: 5, sgpa: 5, marks: 2, 'grade card': 5, 'transfer certificate': 5, institute: 2, faculty: 3, professor: 2 },
  Finance: { invoice: 5, 'tax return': 5, 'income tax': 5, 'bank statement': 5, 'account number': 3, 'opening balance': 5, 'closing balance': 5, payslip: 5, salary: 3, 'amount due': 4, 'total amount': 3, gst: 3, vat: 3, loan: 4, receipt: 3, ifsc: 4, iban: 4, balance: 2, payment: 2, interest: 1, mortgage: 4, 'amount payable': 4, 'billing period': 4, 'electricity bill': 5, 'gas bill': 5, 'water bill': 5, 'phone bill': 5, 'credit card': 4, 'credit limit': 3, 'debit card': 5, bank: 3, 'account statement': 5, 'mutual fund': 5, dividend: 4, 'fixed deposit': 5, 'recurring deposit': 5, instalment: 3, installment: 3, 'bill date': 4, 'total due': 4, 'now due': 3, 'meter reading': 4, 'net pay': 4, tax: 2, 'property tax': 5, 'provident fund': 6, passbook: 4, shares: 3, shareholder: 4, securities: 4, demat: 5, portfolio: 3, 'direct debit': 4, 'monthly bill': 4, 'bill number': 4, payable: 3, cheque: 5, rupees: 3, donation: 4, quotation: 4, estimate: 2, 'tax deducted': 5, outstanding: 3, emi: 3 },
  Medical: { prescription: 5, diagnosis: 5, patient: 4, hospital: 3, clinic: 3, dosage: 4, 'blood test': 5, vaccination: 5, laboratory: 3, haemoglobin: 5, hemoglobin: 5, physician: 3, medication: 4, doctor: 2, symptoms: 3, allergy: 3, 'medical certificate': 6, radiology: 5, mri: 5, 'x-ray': 5, 'ct scan': 5, ultrasound: 5, scan: 2, tablet: 2, tablets: 3, capsule: 3, capsules: 3, dose: 3, fever: 3, dental: 4, dentist: 4, optometrist: 4, surgery: 3, pharmacy: 4, 'discharge summary': 5, immunisation: 5, immunization: 5, allergic: 3, allergist: 5, consultant: 1, injector: 4, adrenaline: 4, inhaler: 4, insulin: 4, antibiotic: 4, gestational: 5, fetal: 5, foetal: 5, obstetric: 5, cardiology: 5, haematology: 5, hematology: 5, platelets: 4, glucose: 3, cholesterol: 3, lens: 2, lenses: 2, syrup: 3, ointment: 4, hypertension: 4, diabetes: 4, asthma: 4, 'chest pain': 4 },
  Insurance: { 'insurance policy': 6, 'policy number': 5, 'policy no': 5, policyholder: 5, insured: 4, insurer: 5, premium: 4, 'sum insured': 6, coverage: 3, deductible: 4, claim: 2, beneficiary: 3, insurance: 4, underwriter: 4, 'life assured': 6, 'life policy': 5, 'policy term': 4, nominee: 2, 'no claim bonus': 4, 'cover note': 5, mediclaim: 6, indemnity: 4, assured: 3, 'surrender value': 5, endowment: 4, tpa: 4, cashless: 3, peril: 3, perils: 3, 'limit of liability': 4 },
  Personal: { 'last will': 6, testament: 5, 'power of attorney': 5, 'marriage certificate': 6, 'birth certificate': 6, 'rental agreement': 5, 'lease agreement': 5, tenant: 4, landlord: 4, affidavit: 4, 'dear ': 1, agreement: 1, resume: 1, 'work experience': 4, 'curriculum vitae': 5, tenancy: 5, divorce: 5, membership: 3, deed: 2, 'certificate of marriage': 6, 'certificate of birth': 6, 'employment contract': 5, 'contract of employment': 5, 'notice period': 3, 'non-disclosure': 5, decree: 5, court: 4, petition: 4, notary: 4, 'sworn': 3, solemnly: 3, vendor: 1, purchaser: 3, 'sale deed': 6, 'gift deed': 6, donee: 5, executed: 2, hereby: 1, 'this agreement': 3, confidential: 1, marriage: 4, attorney: 3, 'date of joining': 4, 'offer of employment': 6, 'experience certificate': 5 },
}

/** Shapes that give a kind of paper away whatever it is about: doses, names of conditions and operations. */
const CATEGORY_SHAPES: Partial<Record<Exclude<Category, 'Other'>, [RegExp, number][]>> = {
  Medical: [
    [/\b\d+(?:\.\d+)?\s?(?:mg|mcg|µg|iu)\b/, 4],
    [/\b\w{3,}(?:itis|ectomy|oscopy|aemia|plasty)\b/, 4],
    [/\b\d+(?:\.\d+)?\s?ml\b/, 2],
  ],
  Education: [[/\bclass\s+(?:\d{1,2}|[ivx]{1,4})\b/, 2]],
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export type Classification = { category: Category; confidence: number; evidence: string[] }

export function classify(pages: readonly Page[], fileName = ''): Classification {
  const text = fullText(pages.slice(0, 5)).toLowerCase()
  const name = fileName.toLowerCase().replace(/[._-]+/g, ' ')
  const scores = Object.entries(CATEGORY_TERMS).map(([category, terms]) => {
    let score = 0
    const evidence: string[] = []
    for (const [term, weight] of Object.entries(terms)) {
      const pattern = new RegExp(`(?<![a-z])${escapeRegex(term)}(?![a-z])`, 'g')
      const hits = text.match(pattern)?.length ?? 0
      const inName = pattern.test(name)
      if (!hits && !inName) continue
      score += weight * (Math.min(hits, 3) ** 0.5) + (inName ? weight * 1.2 : 0)
      evidence.push(term.trim())
    }
    for (const [shape, weight] of CATEGORY_SHAPES[category as Exclude<Category, 'Other'>] ?? []) {
      const found = shape.exec(text)
      if (!found) continue
      score += weight
      evidence.push(found[0])
    }
    return { category: category as Category, score, evidence }
  }).sort((a, b) => b.score - a.score)

  const [first, second] = scores
  if (first.score < 3) return { category: 'Other', confidence: 0, evidence: [] }
  const margin = first.score / (first.score + second.score)
  const strength = Math.min(1, first.score / 14)
  return {
    category: first.category,
    confidence: Math.round(Math.min(0.97, margin * (0.55 + 0.45 * strength)) * 100) / 100,
    evidence: first.evidence.slice(0, 5),
  }
}

const TITLE_NOISE = /^(page \d+|confidential|original|copy|www\.|https?:|tel|phone|fax|email)/i

/** A readable title from the document's own heading, falling back to the file name. */
export function suggestTitle(pages: readonly Page[], fileName: string): { title: string; source: 'document' | 'file name' } {
  const lines = (pages[0]?.text ?? '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim())
  const heading = lines.slice(0, 12).find((line) => {
    const letters = line.replace(/[^\p{L}]/gu, '').length
    const words = line.split(' ').length
    return line.length >= 5 && line.length <= 80 && words <= 10 && letters / line.length > 0.6
      && !TITLE_NOISE.test(line) && !/[:;,]$/.test(line) && !line.includes('<<')
  })
  if (heading) {
    const isShouting = heading === heading.toUpperCase()
    const title = isShouting ? heading.toLowerCase().replace(/(^|[\s(/-])\p{L}/gu, (c) => c.toUpperCase()) : heading
    return { title, source: 'document' }
  }
  return { title: titleFromFileName(fileName), source: 'file name' }
}

export function titleFromFileName(fileName: string): string {
  let base = fileName.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  // Hyphens stand for spaces only where the name has none, and never in dates.
  if (!base.includes(' ')) base = base.replace(/(?<=\p{L})-+(?=[\p{L}\d])|(?<=\d)-+(?=\p{L})/gu, ' ')
  return (base.charAt(0).toUpperCase() + base.slice(1) || 'Untitled document').slice(0, 200)
}

export function suggestTags(pages: readonly Page[], classification: Classification, limit = 5): string[] {
  const text = fullText(pages)
  const tags = new Set<string>(classification.evidence.filter((term) => term.length > 3).slice(0, 2))
  const counts = new Map<string, number>()
  for (const word of tokenize(text)) {
    if (word.length >= 5 && !/\d/.test(word)) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  for (const [word, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    if (tags.size >= limit || count < 3) break
    if (![...tags].some((tag) => tag.includes(word))) tags.add(word)
  }
  // The year the document speaks about, only when it is clearly the main one.
  const years = new Map<string, number>()
  for (const [year] of text.matchAll(/\b20[0-4]\d\b/g)) years.set(year, (years.get(year) ?? 0) + 1)
  const topYear = [...years].sort((a, b) => b[1] - a[1])[0]
  if (topYear && topYear[1] >= 2 && tags.size < limit) tags.add(topYear[0])
  return [...tags].map((tag) => tag.toLowerCase().slice(0, 40)).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Key details
// ---------------------------------------------------------------------------

export type Detail = { label: string; value: string; page: number }

const DETAIL_PATTERNS: [string, RegExp][] = [
  ['Policy number', /policy\s*(?:no|number|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]{4,24})/gi],
  ['Passport number', /passport\s*(?:no|number|#)\.?\s*[:#]?\s*([A-Z][A-Z0-9]{6,9})\b/gi],
  ['Licence number', /licen[cs]e\s*(?:no|number|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9 /-]{4,22}[A-Z0-9])/gi],
  ['Invoice number', /invoice\s*(?:no|number|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]{2,24})/gi],
  ['Registration number', /registration\s*(?:no|number|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9 -]{3,18}[A-Z0-9])/gi],
  ['Account number', /account\s*(?:no|number|#)\.?\s*[:#]?\s*([0-9Xx*][0-9Xx* -]{4,24}[0-9])/gi],
  ['Total', /(?:grand\s*total|total\s*(?:amount|due|payable)?|amount\s*(?:due|payable))\s*[:-]?\s*((?:[$€£₹]|rs\.?|inr|usd|eur|gbp)\s*[\d,]+(?:\.\d{1,2})?)/gi],
  ['Premium', /premium\s*(?:amount|paid|payable)?\s*[:-]?\s*((?:[$€£₹]|rs\.?|inr|usd|eur|gbp)\s*[\d,]+(?:\.\d{1,2})?)/gi],
  ['Email', /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi],
]

/** Labelled values copied exactly as printed. */
export function extractDetails(pages: readonly Page[]): Detail[] {
  const out: Detail[] = []
  const seen = new Set<string>()
  for (const page of pages) {
    for (const [label, pattern] of DETAIL_PATTERNS) {
      for (const match of page.text.matchAll(pattern)) {
        const value = match[1].replace(/\s+/g, ' ').trim()
        // An identifier without a digit is a word that followed the label.
        if (label.endsWith('number') && !/\d/.test(value)) continue
        const key = `${label}|${value}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ label, value, page: page.n })
        if (out.length >= 20) return out
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export type Passage = Quote & { score: number }
export type Answer = {
  /** `found` only when the passages really cover the question. */
  status: 'found' | 'weak' | 'none'
  passages: Passage[]
}

const EXPANSIONS: Record<string, string[]> = {
  expire: ['expiry', 'expiration', 'valid', 'until'], expiry: ['expire', 'expiration', 'valid', 'until'],
  cost: ['price', 'amount', 'total', 'fee', 'premium'], price: ['cost', 'amount', 'total'], pay: ['payment', 'amount', 'due', 'payable'],
  owner: ['holder', 'name', 'insured'], phone: ['telephone', 'mobile', 'contact'], address: ['residence', 'street'],
  rent: ['monthly', 'payable'], cancel: ['termination', 'terminate', 'cancellation'], end: ['terminate', 'termination', 'expiry'],
  born: ['birth'], salary: ['wage', 'pay', 'income'], long: ['term', 'period', 'duration'], much: ['amount', 'total', 'premium'],
}

/** Finds the sentences that answer a question. It quotes; it never composes. */
export function answerQuestion(question: string, pages: readonly Page[], limit = 3): Answer {
  const asked = [...new Set(tokenize(question))]
  if (!asked.length) return { status: 'none', passages: [] }
  const sentences = splitSentences(pages).filter((s) => s.text.length > 3)
  // Labelled forms break "Policy number" from its value, so look at pairs too.
  const units = sentences.map((s, i) => {
    const next = sentences[i + 1]
    const short = s.text.length < 60 && next && next.page === s.page && next.text.length < 160
    return { text: short ? `${s.text} ${next.text}` : s.text, page: s.page }
  }).map((u) => ({ ...u, text: u.text.slice(0, 500), terms: stems(u.text) }))
  if (!units.length) return { status: 'none', passages: [] }

  const documentFrequency = new Map<string, number>()
  for (const u of units) for (const t of new Set(u.terms)) documentFrequency.set(t, (documentFrequency.get(t) ?? 0) + 1)
  const averageLength = units.reduce((sum, u) => sum + u.terms.length, 0) / units.length
  const idf = (term: string) => {
    const n = documentFrequency.get(term) ?? 0
    return Math.log(1 + (units.length - n + 0.5) / (n + 0.5))
  }

  const query = asked.map((word) => ({
    primary: stem(word),
    related: (EXPANSIONS[word] ?? []).map(stem),
  }))
  const wantsDate = /\b(when|date|expir\w*|until|deadline|due)\b/i.test(question)
  const wantsNumber = /\b(how (much|many|long)|number|amount|cost|price|total|fee|premium)\b/i.test(question)

  const scored = units.map((u) => {
    const counts = new Map<string, number>()
    for (const t of u.terms) counts.set(t, (counts.get(t) ?? 0) + 1)
    const bm25 = (term: string) => {
      const tf = counts.get(term) ?? 0
      return tf ? (idf(term) * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * u.terms.length) / averageLength)) : 0
    }
    let score = 0
    let covered = 0
    for (const { primary, related } of query) {
      const direct = bm25(primary)
      const indirect = Math.max(0, ...related.map(bm25)) * 0.6
      if (direct || indirect) covered += direct ? 1 : 0.6
      score += Math.max(direct, indirect)
    }
    const coverage = covered / query.length
    if (score > 0) {
      if (wantsDate && findDates(u.text, true).length) score *= 1.5
      if (wantsNumber && /\d/.test(u.text)) score *= 1.3
    }
    return { text: u.text, page: u.page, score: score * (0.4 + coverage), coverage }
  }).filter((u) => u.score > 0).sort((a, b) => b.score - a.score)

  if (!scored.length) return { status: 'none', passages: [] }
  const kept: typeof scored = []
  for (const s of scored) {
    if (kept.length >= limit || s.score < scored[0].score * 0.45) break
    if (!kept.some((k) => k.text.includes(s.text) || s.text.includes(k.text))) kept.push(s)
  }
  return {
    status: scored[0].coverage >= 0.5 ? 'found' : 'weak',
    passages: kept.map(({ text, page, score }) => ({ text, page, score: Math.round(score * 100) / 100 })),
  }
}

// ---------------------------------------------------------------------------
// Near-duplicate signature
// ---------------------------------------------------------------------------

export const SIGNATURE_SIZE = 64

function hash32(text: string, seed: number): number {
  let h = 2166136261 ^ seed
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  h ^= h >>> 15
  h = Math.imul(h, 2246822507)
  return (h ^ (h >>> 13)) | 0
}

/**
 * MinHash over three-word shingles. The share of equal positions between two
 * signatures estimates how much text two documents have in common. `null` when
 * there is too little text for that to mean anything.
 */
export function textSignature(pages: readonly Page[]): number[] | null {
  const words = fullText(pages).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (words.length < 20) return null
  const signature = new Array<number>(SIGNATURE_SIZE).fill(0x7fffffff)
  const step = Math.max(1, Math.floor(words.length / 20000))
  for (let i = 0; i + 2 < words.length; i += step) {
    const base = hash32(`${words[i]} ${words[i + 1]} ${words[i + 2]}`, 0)
    for (let k = 0; k < SIGNATURE_SIZE; k++) {
      // A cheap family of permutations of the one hash.
      const value = (Math.imul(base ^ (k * 0x9e3779b1), 0x85ebca6b) ^ (base >>> (k % 13))) | 0
      if (value < signature[k]) signature[k] = value
    }
  }
  return signature
}

export function signatureSimilarity(a: readonly number[], b: readonly number[]): number {
  return a.filter((value, i) => value === b[i]).length / SIGNATURE_SIZE
}
