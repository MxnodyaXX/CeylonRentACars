import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync } from 'node:fs'

// Ceylon Rent A Cars admin panel — runs beside the customer site (5173)
export default defineConfig(({ mode }) => {
  // `npm run dev:test-copy` must never fall back to the live keys in .env.local
  if (mode === 'staging' && !existsSync('.env.staging.local')) {
    throw new Error('No admin/.env.staging.local — copy .env.staging.example to it and fill in the TEST project\'s URL and key (see supabase/STAGING.md). Not starting, so the live database isn\'t used by mistake.')
  }
  return {
    plugins: [react()],
    // which version had a problem (Admin → App errors): the commit Vercel built, or 'dev'
    define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7) || 'dev') },
    server: { port: 5174, strictPort: true },
    preview: { port: 4174 },
  }
})
