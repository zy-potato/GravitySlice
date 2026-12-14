import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test'

// 按进程隔离产物目录（M2-3 遗留），避免多会话误并跑时互相清空 test-results 与 playwright-report
const rawRunId = process.env.GS_PW_RUN_ID?.trim().replace(/[^a-zA-Z0-9._-]/g, '_')
const runId = rawRunId || String(process.pid)
process.env.GS_PW_RUN_ID = runId

const scope = process.env.GS_E2E_SCOPE
type Projects = NonNullable<PlaywrightTestConfig['projects']>
type WebServers = Extract<NonNullable<PlaywrightTestConfig['webServer']>, unknown[]>

const localProjects: Projects = [
  // local 项目：VITE_DATA_MODE 缺省（本机内存实现），跑 tests/e2e 下除 api 专属用例以外的用例
  {
    name: 'mobile',
    testIgnore: ['**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/sms-login-api.spec.ts', '**/admin.spec.ts', '**/api/*.spec.ts'],
    use: { ...devices['iPhone 13'], viewport: { width: 375, height: 812 } },
  },
  {
    name: 'desktop',
    testIgnore: ['**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/sms-login-api.spec.ts', '**/admin.spec.ts', '**/api/*.spec.ts'],
    use: { viewport: { width: 1280, height: 800 } },
  },
]

const apiProjects: Projects = [
  // api 项目（V1.2-4b / V1.2-6 / V1.2-7b / V1.3-2）：真浏览器连接本机 Docker 8787（VITE_DATA_MODE=api）
  {
    name: 'api-mobile',
    testMatch: ['**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/sms-login-api.spec.ts'],
    use: { ...devices['iPhone 13'], viewport: { width: 375, height: 812 }, baseURL: 'http://localhost:5199' },
  },
  {
    name: 'api-desktop',
    testMatch: ['**/api-smoke.spec.ts', '**/realtime-api.spec.ts', '**/video-api.spec.ts', '**/sms-login-api.spec.ts', '**/admin.spec.ts', '**/api/*.spec.ts'],
    use: { viewport: { width: 1280, height: 800 }, baseURL: 'http://localhost:5199' },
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
  projects: scope === 'api' ? apiProjects : localProjects,
  webServer: scope === 'api' ? apiWebServers : localWebServers,
})
