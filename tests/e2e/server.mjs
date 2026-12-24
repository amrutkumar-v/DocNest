// Serves the production build the way Vercel does: same headers (including the
// Content-Security-Policy) and same rewrites, both read from vercel.json. Only
// the Supabase address is swapped for the local one, so a policy that would
// break the live site breaks these tests too.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const [root = 'node_modules/.e2e', port = '4173'] = process.argv.slice(2)
const { headers, rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8'))
const api = /VITE_SUPABASE_URL=(\S+)/.exec(readFileSync('.env.test.local', 'utf8'))[1]
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.gz': 'application/octet-stream',
}

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
  for (const rule of headers) {
    if (new RegExp(`^${rule.source}$`).test(path)) {
      for (const { key, value } of rule.headers) {
        if (key !== 'Strict-Transport-Security') response.setHeader(key, value.replaceAll(/https:\/\/[a-z0-9]+\.supabase\.co/g, api))
      }
    }
  }
  let file = join(root, normalize(path))
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (!rewrites.some((rule) => new RegExp(`^${rule.source}$`).test(path))) return response.writeHead(404).end('Not found')
    file = join(root, 'index.html')
  }
  response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
  response.end(readFileSync(file))
}).listen(Number(port), '127.0.0.1', () => console.log(`Serving ${root} on http://localhost:${port}`))
