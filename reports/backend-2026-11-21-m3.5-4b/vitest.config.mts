import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': '/Users/zy/Personal/引力切片GravitySlice/src' } },
  test: { environment: 'node', include: ['*.test.ts'], root: fileURLToPath(new URL('.', import.meta.url)), testTimeout: 120000 },
})
