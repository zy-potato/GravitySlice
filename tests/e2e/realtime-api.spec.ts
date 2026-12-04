/**
 * V1.2-5 实时网关真浏览器 E2E（GS_E2E_SCOPE=api，连本机 Docker：api 8787 / realtime 8788 / Mailpit 8025）。
 * 两个浏览器上下文（A=发起人，B=回应人）验证「推送比轮询快」：
 *   a. 信号回应 → 发起人 ≤3s 看到（远小于 15s 轮询）；同意后回应人 ≤3s 看到；接头房间互发消息 ≤3s
 *   b. 私信消息请求 → 对方私信列表 ≤3s 出现
 *   c. 兜底：阻断票据接口（网关不可用）时消息仍在轮询周期内（5s，宽限 12s）到达，且 data-rt-status 不为 open
 *   d. [gs:coffee] 经推送端到端渲染为 role=img「咖啡」
 * 数据全部带唯一前缀，不清库；信号结束后 best-effort 收起。每个用例实测到达延迟写入 testInfo 注解（latency:*）。
 */
import type { Browser, BrowserContext, Locator, Page, TestInfo } from '@playwright/test'

import { chooseAuthProvider, enter, enterAsRegistered, expect, grantGeolocation, openEmitSignal, test } from './helpers'

const PUSH_MS = 3_000
const POLL_FALLBACK_MS = 12_000
const MAILPIT = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '')

interface Peer {
  context: BrowserContext
  page: Page
  errors: string[]
}

/** 与当前 project 同一设备配置的第二个独立上下文（独立 Cookie = 另一个游客） */
async function openPeer(browser: Browser, testInfo: TestInfo, opts: { blockTicket?: boolean } = {}): Promise<Peer> {
  const use = testInfo.project.use
  const context = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? undefined,
    userAgent: use.userAgent,
    isMobile: use.isMobile,
    hasTouch: use.hasTouch,
    deviceScaleFactor: use.deviceScaleFactor,
  })
  await grantGeolocation(context)
  if (opts.blockTicket) await context.route('**/api/realtime/ticket', (route) => route.abort())
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`[pageerror] ${String(err)}`))
  if (!opts.blockTicket) {
    // 阻断票据时浏览器自带的网络失败日志属预期，不计入
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`)
    })
  }
  return { context, page, errors }
}

const rtStatus = (page: Page) => page.locator('html').getAttribute('data-rt-status')

async function waitRealtimeOpen(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-rt-status', 'open', { timeout: 15_000 })
}

/** 计时：触发动作后等 locator 可见，返回耗时 ms；超过 limit 视为失败 */
async function timedVisible(testInfo: TestInfo, label: string, locator: Locator, limit: number): Promise<number> {
  const t0 = Date.now()
  await expect(locator, `${label} 应在 ${limit}ms 内到达`).toBeVisible({ timeout: limit })
  const ms = Date.now() - t0
  testInfo.annotations.push({ type: `latency:${label}`, description: `${ms}ms` })
  return ms
}

async function enterNearby(page: Page): Promise<void> {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function enterRegisteredNearby(page: Page): Promise<void> {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function emitCoffeeSignal(page: Page, note: string): Promise<void> {
  await openEmitSignal(page)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await dialog.getByRole('textbox', { name: /^说一句/ }).fill(note)
  await dialog.getByRole('textbox', { name: /^约在哪/ }).fill('楼下咖啡馆')
  await dialog.getByRole('button', { name: '下一步' }).click()
  await dialog.getByRole('button', { name: '发出信号' }).click()
  await expect(dialog).toHaveCount(0)
}

async function otpFromMailpit(email: string): Promise<string> {
  const target = email.toLowerCase()
  let code = ''
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${target}`)}&limit=5`)
        if (!res.ok) return ''
        const list = (await res.json()) as { messages?: { ID: string }[] }
        const id = list.messages?.[0]?.ID
        if (!id) return ''
        const detail = (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Subject?: string; Text?: string }
        code = /\b(\d{6})\b/.exec(`${detail.Subject ?? ''} ${detail.Text ?? ''}`)?.[1] ?? ''
        return code
      },
      { timeout: 15_000 },
    )
    .toMatch(/^\d{6}$/)
  return code
}

/** 游客原地升级为邮箱正式账号，返回引力号 */
async function upgradeByEmail(page: Page, email: string, nickname: string): Promise<string> {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
  await page.getByTestId('me-upgrade-trigger').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  await chooseAuthProvider(drawer, 'email')
  await drawer.getByTestId('auth-identifier-input').fill(email)
  await drawer.getByTestId('auth-send-code').click()
  await drawer.getByTestId('auth-code-input').fill(await otpFromMailpit(email))
  await drawer.getByTestId('auth-upgrade-nickname').fill(nickname)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0, { timeout: 15_000 })
  const text = (await page.getByTestId('me-slice-id').innerText()).trim()
  const sliceId = /((?:XL|GS)\d{8})$/.exec(text)?.[1]
  expect(sliceId, `未拿到引力号：${text}`).toBeTruthy()
  return sliceId!
}

/** A 发信号 → B 想加入 → A 同意 → 双方进接头房间。返回收起信号的清理函数。 */
async function signalToMeetRoom(
  a: Page,
  b: Page,
  testInfo: TestInfo,
  tag: string,
  limits: { respond: number; accept: number },
): Promise<void> {
  const note = `rt${tag}`
  await emitCoffeeSignal(a, note)
  const myCard = a.getByRole('region', { name: /^我发起的「.+」信号$/ })
  await expect(myCard).toBeVisible()

  await b.getByRole('tab', { name: '咖啡' }).click()
  const row = b.locator('article[data-signal-id]').filter({ hasText: note })
  await expect(row).toBeVisible({ timeout: 15_000 })
  await row.getByTestId('join-button').click()
  await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')

  // 回应 → 发起人名单出现（推送 ≤3s，不等 15s 轮询）
  const responder = myCard.getByTestId('responder')
  await timedVisible(testInfo, `respond-to-owner-${tag}`, responder, limits.respond)

  await myCard.getByRole('button', { name: /^同意「/ }).click()
  // 同意 → 回应人「消息 → 接头」列表出现房间（meet 事件触发 useMeetRooms 刷新；附近行的「对方已同意」走快查轮询，不在推送范围）
  await b.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '消息', exact: true }).first().click()
  await b.getByRole('tab', { name: '接头房间' }).click()
  const roomRow = b.getByTestId('meet-room-row').first()
  await timedVisible(testInfo, `accept-to-responder-${tag}`, roomRow, limits.accept)
  await roomRow.click()
  await expect(b.getByTestId('meet-input')).toBeVisible()
  await myCard.getByTestId('meet-entry').click()
  await expect(a.getByTestId('meet-input')).toBeVisible()
}

/** best-effort：在「附近」页结束自己刚发的信号，保持开发库干净 */
async function endMySignal(a: Page): Promise<void> {
  try {
    await a.goto('/')
    const end = a.getByRole('button', { name: /^结束这条/ }).first()
    await end.click({ timeout: 8_000 })
    await a.getByRole('button', { name: '确定结束' }).click({ timeout: 5_000 })
  } catch {
    // 信号 30 分钟后自然过期
  }
}

async function sendMeet(page: Page, text: string): Promise<void> {
  await page.getByTestId('meet-input').fill(text)
  await page.getByTestId('meet-send').click()
  await expect(page.getByTestId('meet-message').filter({ hasText: text }).first()).toBeVisible()
}

test.describe('V1.2-5 实时网关（真浏览器连 Docker）', () => {
  test('a+d. 信号回应 / 同意 / 接头消息经推送 ≤3s 到达；[gs:coffee] 渲染为「咖啡」图形', async ({ page, browser }, testInfo) => {
    test.setTimeout(120_000)
    const tag = Date.now().toString(36).slice(-5)
    await grantGeolocation(page.context())
    const peer = await openPeer(browser, testInfo)
    try {
      await enterRegisteredNearby(page)
      await enterRegisteredNearby(peer.page)
      await waitRealtimeOpen(page)
      await waitRealtimeOpen(peer.page)

      await signalToMeetRoom(page, peer.page, testInfo, tag, { respond: PUSH_MS, accept: PUSH_MS })

      // 接头房间：A 发 → B ≤3s；B 回含表情的消息 → A ≤3s 看到 role=img「咖啡」
      const textA = `到了${tag}`
      await sendMeet(page, textA)
      await timedVisible(testInfo, 'meet-msg-A-to-B', peer.page.getByTestId('meet-message').filter({ hasText: textA }), PUSH_MS)

      await peer.page.getByTestId('meet-input').fill(`来杯[gs:coffee]${tag}`)
      await peer.page.getByTestId('meet-send').click()
      const emojiMsg = page.getByTestId('meet-message').filter({ hasText: tag }).filter({ has: page.getByRole('img', { name: '咖啡' }) })
      await timedVisible(testInfo, 'meet-emoji-B-to-A', emojiMsg, PUSH_MS)
      await expect(page.getByTestId('meet-messages').getByText('[gs:coffee]')).toHaveCount(0)

      expect(peer.errors).toEqual([])
    } finally {
      await endMySignal(page)
      await peer.context.close()
    }
  })

  test('c. 阻断实时票据时回落轮询：接头消息仍在 12s 内到达，data-rt-status 不为 open', async ({ page, browser }, testInfo) => {
    test.setTimeout(150_000)
    const tag = Date.now().toString(36).slice(-5)
    await grantGeolocation(page.context())
    const peer = await openPeer(browser, testInfo, { blockTicket: true })
    try {
      await enterRegisteredNearby(page)
      await enterRegisteredNearby(peer.page)
      await waitRealtimeOpen(page)
      // B 拿不到票据：状态绝不会是 open
      await expect.poll(() => rtStatus(peer.page), { timeout: 5_000 }).not.toBe('open')

      // B 无推送：同意结果靠 15s 轮询，给 35s
      await signalToMeetRoom(page, peer.page, testInfo, `c${tag}`, { respond: PUSH_MS, accept: 35_000 })
      expect(await rtStatus(peer.page)).not.toBe('open')

      const text = `轮询兜底${tag}`
      await sendMeet(page, text)
      await timedVisible(testInfo, 'poll-fallback-meet-A-to-B', peer.page.getByTestId('meet-message').filter({ hasText: text }), POLL_FALLBACK_MS)
    } finally {
      await endMySignal(page)
      await peer.context.close()
    }
  })

  test('b+d. 私信消息请求经推送 ≤3s 出现在对方列表；对方回复含 [gs:coffee] ≤3s 渲染图形', async ({ page, browser }, testInfo) => {
    test.setTimeout(150_000)
    const tag = Date.now().toString(36).slice(-5)
    await grantGeolocation(page.context())
    const peer = await openPeer(browser, testInfo)
    try {
      await enterNearby(page)
      await enterNearby(peer.page)
      const nickA = `甲${tag}`
      const nickB = `乙${tag}`
      await upgradeByEmail(page, `rt-a-${tag}@example.com`, nickA)
      const sliceB = await upgradeByEmail(peer.page, `rt-b-${tag}@example.com`, nickB)

      // B 停在私信列表等消息
      await peer.page.goto('/messages?tab=dm')
      await expect(peer.page.getByTestId('messages-tab-dm')).toHaveAttribute('aria-selected', 'true')
      await waitRealtimeOpen(peer.page)
      await expect(peer.page.getByTestId('dm-conversation-row')).toHaveCount(0)
      await expect(peer.page.getByTestId('dm-requests-entry')).toBeVisible()
      await expect(peer.page.getByTestId('dm-requests-count')).toHaveCount(0)

      // A 进 B 主页发一条消息请求
      await page.goto(`/u/${sliceB}`)
      await page.getByTestId('profile-dm-btn').click()
      await waitRealtimeOpen(page)
      await page.getByTestId('dm-input').fill(`你好${tag}`)
      const sentAt = Date.now()
      await page.getByTestId('dm-send').click()

      // 陌生人请求不进收件箱主列表，只在顶部「消息请求」入口显示「N 条请求」；计数出现即证明推送到达
      // 从 A 点发送起算（含 A 侧写库往返，偏保守）
      await expect(peer.page.getByTestId('dm-requests-count')).toBeVisible({ timeout: PUSH_MS })
      const reqMs = Date.now() - sentAt
      testInfo.annotations.push({ type: 'latency:dm-request-to-list', description: `${reqMs}ms` })
      expect(reqMs).toBeLessThan(PUSH_MS)
      await expect(peer.page.getByTestId('dm-requests-count')).toContainText('1')
      await peer.page.getByTestId('dm-requests-entry').click()
      const rowB = peer.page.getByTestId('dm-conversation-row').filter({ hasText: nickA })
      await expect(rowB).toBeVisible()

      // B 打开会话回复含表情 → A 在房间内 ≤3s 看到图形，原文短码不外露
      await rowB.click()
      await expect(peer.page.getByTestId('dm-room')).toBeVisible()
      await peer.page.getByTestId('dm-input').fill(`喝咖啡[gs:coffee]${tag}`)
      await peer.page.getByTestId('dm-send').click()
      const reply = page.getByTestId('dm-message').filter({ hasText: tag }).filter({ has: page.getByRole('img', { name: '咖啡' }) })
      await timedVisible(testInfo, 'dm-emoji-reply-to-A', reply, PUSH_MS)
      await expect(page.getByTestId('dm-messages').getByText('[gs:coffee]')).toHaveCount(0)

      expect(peer.errors).toEqual([])
    } finally {
      await peer.context.close()
    }
  })
})
