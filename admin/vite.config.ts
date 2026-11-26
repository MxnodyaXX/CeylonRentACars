import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Ceylon Rent A Cars admin panel — runs beside the customer site (5173)
export default defineConfig({
  plugins: [react()],
  // which version had a problem (Admin → App errors): the commit Vercel built, or 'dev'
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7) || 'dev') },
  server: { port: 5174, strictPort: true },
  preview: { port: 4174 },
})
