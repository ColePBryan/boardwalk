/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const backend = 'http://localhost:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': backend,
      '/infer': backend,
      '/static': backend,
      '/ws': { target: 'ws://localhost:8000', ws: true },
      // Only the capture API subpaths — /capture itself is a client route.
      '/capture/values': backend,
      '/capture/infer-bands': backend,
      '/capture/save-batch': backend,
      '/capture/stats': backend,
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
  },
})
