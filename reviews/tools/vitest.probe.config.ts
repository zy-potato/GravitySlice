// 审查员一次性探针用的 vitest 配置（不进 CI，pnpm test 不会扫到 reviews/）
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  test: { environment: 'node', include: ['reviews/tools/*.probe.test.ts'] },
})
