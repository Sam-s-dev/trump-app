import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { target: 'chrome100', chunkSizeWarningLimit: 2000 },
  test: { testTimeout: 30000, hookTimeout: 30000 },
})
