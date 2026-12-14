import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const target = process.env.SCRABBLE_API ?? 'http://127.0.0.1:8080'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '^/(reg|login|game|ping|api/profile)(\\?|$)': { target },
      '^/ws(\\?|$)': { target, ws: true },
    },
  },
  test: { include: ['src/**/*.test.ts'] },
})
