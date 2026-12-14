/**
 * V-AgentReviewer Stage 3 真后端端到端验收（tests/e2e/api/agent-admin.spec.ts）：
 * 通过真实 Fastify + PG 16 (`gravityslice_test`) + Redis 7 + 嵌入式 Worker + Header SSE 驱动浏览器验证：
 * 1. 管理后台解锁与「Agent 工作台」入口、健康指标条、基于 `fetch ReadableStream + X-GS-Admin-Token` 的 SSE 连接（全程零 query token）；
 * 2. 提案队列高优置顶排序、人工裁决 `confirm` / `dismiss` + 备注落盘与 Worker 原子执行闭环；
 * 3. `brief` 运营简报与 `ask` 运维问答触发、单运行 SSE 追踪与已核对结果展示（绝不展示 `draft`）；
 * 4. 运行列表 HMAC 键集翻页、步骤轨迹抽屉与 Header 鉴权 JSONL 录制下载（可解析为 format=2 录制）；
 * 5. 方案 B 熔断状态展示与手动复位、SSE 实时事件流滚动呈现；
 * 6. 375px 手机宽度零横向溢出核验。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

interface ReadyPayload {
  proxyUrl: string
  apiUrl: string
  adminToken: string
  seed: {
    highProposalId: string
    normalProposalId: string
    highRunId: string
    normalRunId: string
  }
}

function killProcessTree(child: ChildProcess | null): Promise<void> {
  if (!child || child.killed || child.pid === undefined) return Promise.resolve()
  const pid = child.pid
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      return Promise.resolve()
    }
  }
  return new Promise<void>((resolve) => {
    const forceTimer = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        // ignore
      }
      resolve()
    }, 3_000)
    child.once('exit', () => {
      clearTimeout(forceTimer)
      resolve()
    })
  })
}

async function startAgentE2eServer(): Promise<{ child: ChildProcess; ready: ReadyPayload }> {
  const scriptPath = path.resolve(process.cwd(), 'tests/e2e/api/agent-e2e-server.ts')
  const env = { ...process.env }
  delete env.ALIBABA_CLOUD_ACCESS_KEY_ID
  delete env.ALIBABA_CLOUD_ACCESS_KEY_SECRET
  delete env.ALI_SMS_SIGN_NAME
  delete env.ALI_SMS_TEMPLATE_CODE
  delete env.GS_JEV_KEY
  delete env.GS_JEV_BASE_URL
  delete env.GS_JEV_MODEL
  env.SMS_MODE = 'off'
  env.GS_VITE_URL = 'http://localhost:5199'

  const rootTsconfig = path.resolve(process.cwd(), 'tsconfig.json')
  const child = spawn('pnpm', ['--filter', '@gravityslice/server', 'exec', 'tsx', '--tsconfig', rootTsconfig, scriptPath], {
    cwd: process.cwd(),
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const ready = await new Promise<ReadyPayload>((resolve, reject) => {
    let stdoutBuf = ''
    let stderrBuf = ''
    const timer = setTimeout(() => {
      void killProcessTree(child)
      reject(new Error(`Agent E2E server startup timed out.\nstderr:\n${stderrBuf}\nstdout:\n${stdoutBuf}`))
    }, 30_000)

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8')
      for (const line of stdoutBuf.split('\n')) {
        if (line.startsWith('__AGENT_E2E_READY__:')) {
          clearTimeout(timer)
          try {
            resolve(JSON.parse(line.slice('__AGENT_E2E_READY__:'.length)) as ReadyPayload)
          } catch (err) {
            reject(err)
          }
          return
        }
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8')
    })

    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Agent E2E server exited prematurely (${code}).\nstderr:\n${stderrBuf}`))
    })
  })

  return { child, ready }
}

test.describe('V-AgentReviewer Stage 3 /admin/ Agent 工作台真后端 E2E', () => {
  test.describe.configure({ mode: 'serial' })

  let serverChild: ChildProcess | null = null
  let envInfo: ReadyPayload

  test.beforeAll(async () => {
    test.setTimeout(60_000)
    const started = await startAgentE2eServer()
    serverChild = started.child
    envInfo = started.ready
  })

  test.afterAll(async () => {
    await killProcessTree(serverChild)
  })

  test('1. 完整工作台闭环：Header SSE、高优置顶与裁决、brief/ask、键集翻页/JSONL 录制下载与熔断复位', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const pageErrors: string[] = []
    const leakedQueryUrls: string[] = []
    let sawHeaderSseRequest = false

    page.on('pageerror', (err) => pageErrors.push(String(err)))
    page.on('request', (req) => {
      const url = req.url()
      if (url.includes(envInfo.adminToken) || /[?&](token|admintoken|admin_token|x-gs-admin-token)=/i.test(url)) {
        leakedQueryUrls.push(url)
      }
      if (url.includes('/api/admin/agent/events')) {
        const tokenHeader = req.headers()['x-gs-admin-token']
        if (tokenHeader === envInfo.adminToken) {
          sawHeaderSseRequest = true
        }
      }
    })

    // 1. 打开独立 /admin/ 并输入口令解锁
    await page.goto(`${envInfo.proxyUrl}/admin/`)
    await expect(page.getByTestId('admin-unlock-gate')).toBeVisible()
    await page.getByTestId('admin-token-input').fill(envInfo.adminToken)
    await page.getByTestId('admin-unlock-submit').click()
    await expect(page.getByTestId('admin-nav-agent')).toBeVisible()

    // 2. 进入「Agent 工作台」验证健康条与 Header SSE 连接
    await page.getByTestId('admin-nav-agent').click()
    await expect(page.getByTestId('admin-agent-page')).toBeVisible()
    await expect(page.getByTestId('agent-health-mode')).toContainText('强执模式')
    await expect(page.getByTestId('agent-health-covering')).toContainText('接管中')
    await expect(page.getByTestId('agent-sse-status')).toContainText('实时流已连接', { timeout: 10_000 })
    expect(sawHeaderSseRequest).toBe(true)

    // 3. 提案队列：验证高优置顶排序 + confirm / dismiss 人工裁决闭环
    const rows = page.locator('[data-testid^="agent-proposal-row-"]')
    await expect(rows).toHaveCount(2, { timeout: 10_000 })
    const firstRowTestId = await rows.nth(0).getAttribute('data-testid')
    const secondRowTestId = await rows.nth(1).getAttribute('data-testid')
    expect(firstRowTestId).toBe(`agent-proposal-row-${envInfo.seed.highProposalId}`)
    expect(secondRowTestId).toBe(`agent-proposal-row-${envInfo.seed.normalProposalId}`)

    // 对高优提案执行 confirm + 备注
    await page.getByTestId(`agent-proposal-row-${envInfo.seed.highProposalId}`).click()
    await expect(page.getByTestId('agent-proposal-detail-panel')).toBeVisible()
    await page.getByTestId('agent-decision-note').fill('E2E 人工确认高危违规')
    await page.getByTestId('agent-decision-confirm').click()
    await expect(page.getByTestId('admin-confirm-dialog')).toBeVisible()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('agent-proposal-detail-status')).toContainText('已确认', { timeout: 10_000 })
    await expect(page.getByTestId('agent-proposal-decided-banner')).toContainText('E2E 人工确认高危违规')
    await page.getByTestId('detail-panel-close').click()

    // 对普通提案执行 dismiss + 误报标记 + 备注
    await page.getByTestId(`agent-proposal-row-${envInfo.seed.normalProposalId}`).click()
    await page.getByTestId('agent-decision-mark').selectOption('false_positive')
    await page.getByTestId('agent-decision-note').fill('E2E 复核为正常内容驳回')
    await page.getByTestId('agent-decision-dismiss').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('agent-proposal-detail-status')).toContainText('已驳回', { timeout: 10_000 })
    await page.getByTestId('detail-panel-close').click()

    // 4. 运营简报（brief）与运维问答（ask）触发 + 已核对结果展示（绝不展示 draft）
    await page.getByTestId('agent-subtab-ops-tools').click()
    await expect(page.getByTestId('agent-ops-tools-tab')).toBeVisible()

    await page.getByTestId('agent-brief-focus-input').fill('关注高优队列水位')
    await page.getByTestId('agent-brief-submit').click()
    await expect(page.getByTestId('agent-ops-verified-output')).toContainText('平台整体运行稳定', {
      timeout: 15_000,
    })

    await page.getByTestId('agent-ask-question-input').fill('汇总当前待审队列水位')
    await page.getByTestId('agent-ask-submit').click()
    await expect(page.getByTestId('agent-ops-verified-output')).toContainText('已查询当前队列状态', {
      timeout: 15_000,
    })

    // 5. 运行列表键集翻页 + 步骤轨迹抽屉 + JSONL 录制下载（Header 鉴权）
    await page.getByTestId('agent-subtab-runs').click()
    await expect(page.getByTestId('agent-runs-list')).toBeVisible()
    const runRows = page.locator('[data-testid^="agent-run-row-"]')
    await expect(runRows).toHaveCount(20, { timeout: 10_000 })
    await page.getByTestId('agent-runs-load-more').click()
    await expect(async () => {
      expect(await runRows.count()).toBeGreaterThan(20)
    }).toPass({ timeout: 10_000 })

    // 打开第一条运行（刚跑完的 ask）查看步骤轨迹与下载录制 JSONL
    await runRows.nth(0).click()
    await expect(page.getByTestId('agent-run-detail-panel')).toBeVisible()
    await expect(page.getByTestId('agent-run-steps')).toBeVisible()
    await expect(page.getByTestId('agent-run-verified-output')).toBeVisible()
    const detailText = await page.getByTestId('agent-run-detail-panel').innerText()
    expect(detailText).not.toContain('"draft"')

    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('agent-run-download-recording').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/^agent-run-.*\.jsonl$/)
    const downloadPath = await download.path()
    expect(downloadPath).toBeTruthy()
    const jsonlContent = readFileSync(downloadPath!, 'utf8').trim()
    const parsedLine = JSON.parse(jsonlContent) as { id: string; recording: { format: number; graph: string } }
    expect(parsedLine.recording.format).toBe(2)
    expect(['ask', 'brief', 'audit']).toContain(parsedLine.recording.graph)
    await page.getByTestId('detail-panel-close').click()

    // 6. 方案 B 熔断状态与手动复位 + SSE 实时事件流列表验证
    await page.getByTestId('agent-subtab-breaker').click()
    await expect(page.getByTestId('agent-breaker-state-badge')).toContainText('已熔断')
    await page.getByTestId('agent-breaker-reset-note').fill('E2E 确认原因后手动复位')
    await page.getByTestId('agent-breaker-reset-btn').click()
    await expect(page.getByTestId('admin-confirm-dialog')).toBeVisible()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('agent-breaker-state-badge')).toContainText('正常运行', { timeout: 10_000 })
    await expect(page.getByTestId('agent-breaker-reset-btn')).toBeDisabled()

    // SSE 实时事件流列表应已收到前述裁决/brief/ask 的白名单投影事件
    await expect(page.getByTestId('agent-sse-feed-list')).toBeVisible()
    expect(await page.getByTestId('agent-sse-event-item').count()).toBeGreaterThan(0)

    // 7. 375px 手机宽度零横向溢出复核
    await page.setViewportSize({ width: 375, height: 812 })
    await page.waitForTimeout(200)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(overflow).toBe(false)

    // 8. 零控制台未捕获错误、零 query token 泄露
    expect(pageErrors).toEqual([])
    expect(leakedQueryUrls).toEqual([])
  })
})
