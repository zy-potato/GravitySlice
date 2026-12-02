import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test'

// 按进程隔离产物目录（M2-3 遗留），避免多会话误并跑时互相清空 test-results 与 playwright-report
const rawRunId = process.env.GS_PW_RUN_ID?.trim().replace(/[^a-zA-Z0-9._-]/g, '_')
const runId = rawRunId || String(process.pid)
process.env.GS_PW_RUN_ID = runId

const scope = process.env.GS_E2E_SCOPE
type Projects = NonNullable<PlaywrightTestConfig['projects']>
type WebServers = Extract<NonNullable<PlaywrightTestConfig['webServer']>, unknown[]>

const localProjects: Projects = [
  // local 项目：VITE_DATA_MODE 缺省（本机内存实现），跑 tests/e2e 下除 site/ 与 api 专属用例以外的用例
  {
    name: 'mobile',
    testIgnore: ['**/site/**', '**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/admin.spec.ts'],
    use: { ...devices['iPhone 13'], viewport: { width: 375, height: 812 } },
  },
  {
    name: 'desktop',
    testIgnore: ['**/site/**', '**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/admin.spec.ts'],
    use: { viewport: { width: 1280, height: 800 } },
  },
]

const apiProjects: Projects = [
  // api 项目（V1.2-4b / V1.2-6 / V1.2-7b）：真浏览器连接本机 Docker 8787（VITE_DATA_MODE=api）
  {
    name: 'api-mobile',
    testMatch: ['**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts'],
    use: { ...devices['iPhone 13'], viewport: { width: 375, height: 812 }, baseURL: 'http://localhost:5199' },
  },
  {
    name: 'api-desktop',
    testMatch: ['**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/admin.spec.ts'],
    use: { viewport: { width: 1280, height: 800 }, baseURL: 'http://localhost:5199' },
  },
]

const siteProjects: Projects = [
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
]

const localWebServers: WebServers = [
  {
    // E2E 独占 5199 并每次新起服务：5173 常被其他会话的旧 dev server 占用，复用会拿到热更新前的模块实例
    command: 'pnpm dev --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: false,
    timeout: 120_000,
  },
]

const apiWebServers: WebServers = [
  {
    command: 'pnpm dev --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: false,
    timeout: 120_000,
    env: { VITE_DATA_MODE: 'api', GS_API_PROXY: process.env.GS_API_PROXY ?? 'http://127.0.0.1:8787' },
  },
]

const siteWebServers: WebServers = [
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
]

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: `test-results/run-${runId}`,
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: `playwright-report/run-${runId}` }]],
  use: {
    baseURL: 'http://localhost:5199',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects:
    scope === 'local'
      ? localProjects
      : scope === 'api'
        ? apiProjects
        : scope === 'site'
          ? siteProjects
          : [...localProjects, ...siteProjects],
  webServer:
    scope === 'local'
      ? localWebServers
      : scope === 'api'
        ? apiWebServers
        : scope === 'site'
          ? siteWebServers
          : [...localWebServers, ...siteWebServers],
})
