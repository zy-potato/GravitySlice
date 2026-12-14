import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'aegis-reviewer/testing': fileURLToPath(new URL('./server/node_modules/aegis-reviewer/src/testing.ts', import.meta.url)),
      'aegis-reviewer': fileURLToPath(new URL('./server/node_modules/aegis-reviewer/src/index.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/api/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
