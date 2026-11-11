import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5199',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // local 项目：VITE_DATA_MODE 缺省（本机内存实现），跑 tests/e2e 下除 site/ 以外的用例
    {
      name: 'mobile',
      testIgnore: '**/site/**',
      use: { ...devices['iPhone 13'], viewport: { width: 375, height: 812 } },
    },
    {
      name: 'desktop',
      testIgnore: '**/site/**',
      use: { viewport: { width: 1280, height: 800 } },
    },
    // site 项目（M2-4）：站点前端 5198（VITE_DATA_MODE=site，/api 代理到本地假后端 5197），只跑 tests/e2e/site/
    {
      name: 'site-mobile',
      testMatch: '**/site/**/*.spec.ts',
      use: { ...devices['iPhone 13'], viewport: { width: 375, height: 812 }, baseURL: 'http://localhost:5198' },
    },
    {
      name: 'site-desktop',
      testMatch: '**/site/**/*.spec.ts',
      use: { viewport: { width: 1280, height: 800 }, baseURL: 'http://localhost:5198' },
    },
  ],
  webServer: [
    {
      // E2E 独占 5199 并每次新起服务：5173 常被其他会话的旧 dev server 占用，复用会拿到热更新前的模块实例
      command: 'pnpm dev --port 5199 --strictPort',
      url: 'http://localhost:5199',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // 本地假后端（routes.mjs + 假数据库，DATA §13.5），只监听 127.0.0.1
      command: 'node tests/support/fake-site-server.mjs 5197',
      port: 5197,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'pnpm dev --port 5198 --strictPort',
      url: 'http://localhost:5198',
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_DATA_MODE: 'site', GS_API_PROXY: 'http://127.0.0.1:5197' },
    },
  ],
})
