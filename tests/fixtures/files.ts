/** Synthetic files for tests. Nothing here resembles a real person's document. */

/** A small, valid PDF with real, extractable text: one array of lines per page. */
export function makePdf(pages: string[][]): Uint8Array<ArrayBuffer> {
  const escape = (line: string) => line.replace(/[\\()]/g, (c) => `\\${c}`)
  const objects: string[] = []
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((lines, i) => {
    const text = lines.map((line) => `(${escape(line)}) Tj T*`).join('\n')
    const stream = `BT /F1 12 Tf 16 TL 56 780 Td\n${text}\nET`
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`)
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  })
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = body.length
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Uint8Array.from(body, (c) => c.charCodeAt(0))
}

export const INSURANCE_PAGES = [
  [
    'Motor Insurance Policy',
    'Policy Number: TEST-88231-X',
    'Insured: Sample Person',
    'Period of insurance from 01/04/2026 to 31/03/2027.',
    'Policy expires on 31 March 2027.',
    'Premium: $ 412.50',
  ],
  [
    'Claims',
    'You must report an accident to the insurer within 48 hours.',
    'The deductible for own damage is $ 250 per claim.',
    'The policyholder may cancel this policy with 30 days written notice.',
  ],
]

/** Padding that is not compressible, to exercise real transfer sizes. */
export function makeLargePdf(bytes: number): Uint8Array<ArrayBuffer> {
  const base = makePdf([['Large synthetic file']])
  const out = new Uint8Array(bytes)
  for (let i = 0; i < bytes; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(i + 65536, bytes)))
  out.set(base, 0)
  return out
}
