// Copies the PDF and OCR runtimes into `public/`, so documents are read with
// files served by DocNest itself and never by a third-party CDN.
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageDir = (name) => dirname(require.resolve(`${name}/package.json`))
const target = (...parts) => join(root, 'public', ...parts)

for (const folder of ['pdfjs', 'ocr']) {
  rmSync(target(folder), { recursive: true, force: true })
  mkdirSync(target(folder), { recursive: true })
}

const pdfjs = packageDir('pdfjs-dist')
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(join(pdfjs, folder), target('pdfjs', folder), { recursive: true })

const tesseract = packageDir('tesseract.js')
cpSync(join(tesseract, 'dist', 'worker.min.js'), target('ocr', 'worker.min.js'))
const core = dirname(createRequire(join(tesseract, 'package.json')).resolve('tesseract.js-core/package.json'))
// One build per level of CPU support; the browser downloads only the one it can run.
for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
  cpSync(join(core, `tesseract-core-${variant}.wasm.js`), target('ocr', `tesseract-core-${variant}.wasm.js`))
}
cpSync(join(packageDir('@tesseract.js-data/eng'), '4.0.0_best_int', 'eng.traineddata.gz'), target('ocr', 'eng.traineddata.gz'))
console.log('Copied PDF and OCR runtimes to public/.')
