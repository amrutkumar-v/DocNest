import { fileURLToPath, URL } from 'node:url'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

// Runs against the local Supabase stack only: `npm run db:start` first.
export default defineConfig({
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./supabase/functions/_shared', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    env: loadEnv('test', fileURLToPath(new URL('.', import.meta.url)), ''),
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: 4,
  },
})
