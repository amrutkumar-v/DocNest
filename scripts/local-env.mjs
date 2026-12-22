// Writes `.env.test.local` (git-ignored) with the local stack's URLs and keys, so
// tests never need credentials for a real project.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const cli = process.env.SUPABASE_CLI ?? 'npx --yes supabase@3.7.0'
const output = execSync(`${cli} status -o json`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const status = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1))

if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(status.API_URL)) {
  throw new Error('Refusing to write test credentials for anything but a local stack.')
}
writeFileSync(
  '.env.test.local',
  [
    `VITE_SUPABASE_URL=${status.API_URL}`,
    `VITE_SUPABASE_ANON_KEY=${status.ANON_KEY}`,
    `TEST_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`,
    `TEST_DB_URL=${status.DB_URL}`,
    `TEST_MAILPIT_URL=${status.MAILPIT_URL ?? status.INBUCKET_URL}`,
    '',
  ].join('\n'),
)
console.log(`.env.test.local written for ${status.API_URL}`)
