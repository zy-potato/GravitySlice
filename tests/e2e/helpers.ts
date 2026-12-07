/**
 * M1 广场 E2E 公共工具：零 console error 自动断言、定位模拟、隐私检查、截图落盘。
 * 只访问本地 dev server（playwright.config.ts webServer），不触达任何线上站点。
 */
import path from 'node:path'

import { test as base, expect, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test'

import { snapToGrid } from '@/lib/grid'
import { PLACES } from '@/lib/location'
import { e2eArchiveDir } from '../report-output'

/** 非网格的「精确」定位坐标：任何时刻都不应出现在 DOM / URL / 存储里 */
export const PRECISE = { latitude: 31.23456, longitude: 121.47891 } as const

/** §9.5 允许的全部 localStorage 键 */
export const ALLOWED_KEYS = [
  'gs.visitorId',
  'gs.visitorKey',
  'gs.profile',
  'gs.registeredHint',
  'gs.accounts',
  'gs.follows',
  'gs.origin',
  'gs.radius',
  'gs.slice',
  'gs.demoHidden',
  'gs.demoBannerClosed',
  'gs.recentPlaces',
  // 以「.」结尾的是前缀：本机保留的演示/本机帖标记（§25.2）、评论（§26.2）、转信号记录（§27.2）与本机会话（§31，信号坐标只存 200m 网格吸附值）
  'gs.postMarks.',
  'gs.comments.',
  'gs.postConversions.',
  'gs.localSession.',
  'gs.notifications.',
  'gs.privacy.',
  'gs.searchHistory.',
  'gs.footprint.',
  'gs.postViews.',
  'gs.systemNotify.',
  'gs.dm',
  // V1.1-6b 设备级设置（§39.3）：gs.settings.theme（light|dark）、gs.settings.motion（reduce），不含坐标与凭证
  'gs.settings.',
] as const

/** V1.1-6b：sessionStorage 唯一允许的键（「我发起的」分段记忆，值只能是 live | history） */
export const ALLOWED_SESSION_KEYS = ['gs.meSignalsTab'] as const

/** 每个用例自动收集 console error / pageerror，结束时断言为空 */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return
        // WebKit 原生 <video controls> 在 blob 地址上加载自带控件图标失败时的内部日志（来自浏览器的媒体控件，不是页面代码）；
        // 只放过这一种固定前缀，其余 console error 照常拦截
        if (/^Button failed to load, iconName = [\w-]+-placard, layoutTraits = /.test(msg.text())) return
        errors.push(`[console] ${msg.text()}`)
      })
      page.on('pageerror', (err) => errors.push(`[pageerror] ${String(err)}`))
      await use(errors)
      expect(errors, `发现 console 错误:\n${errors.join('\n')}`).toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

export const rows = (page: Page) => page.locator('#nearby-panel li')
/** 视口 ≥1024 时无演示提示条，说明移到右栏 complementary「位置与玩法」 */
export const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024
export const railDemo = (page: Page) =>
  page.getByRole('complementary', { name: '位置与玩法' }).getByRole('region', { name: '演示模式' })

export const demoRows = (page: Page) => rows(page).filter({ hasText: '演示' })
export const locationButton = (page: Page) => page.getByRole('button', { name: /^当前位置：/ })
/** 定位内联提示条（pending「浏览器在问…」/ waiting / denied / unavailable 四种文案） */
export const notice = (page: Page) => page.getByRole('status').filter({ hasText: /浏览器在问|定位|先看/ })

/** sonner 轻提示 */
export const toasts = (page: Page) => page.locator('[data-sonner-toast]')

/** 授予定位权限并设定坐标 */
export async function grantGeolocation(context: BrowserContext, coords = PRECISE): Promise<void> {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ ...coords, accuracy: 30 })
}

/**
 * 模拟「权限弹窗挂着很久」：包装 getCurrentPosition，把浏览器结果延迟 delayMs 才交给页面。
 * mode=denied 时直接在 delayMs 后回调 PERMISSION_DENIED（模拟用户最终点了拒绝）。
 */
export async function delayGeolocation(
  context: BrowserContext,
  delayMs: number,
  mode: 'granted' | 'denied',
): Promise<void> {
  await context.addInitScript(
    ({ delay, denied }) => {
      const proto = Geolocation.prototype
      const original = proto.getCurrentPosition
      proto.getCurrentPosition = function (success, error, options) {
        if (denied) {
          setTimeout(() => {
            error?.({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 })
          }, delay)
          return
        }
        original.call(
          this,
          (pos) => setTimeout(() => success(pos), delay),
          (err) => setTimeout(() => error?.(err), delay),
          options,
        )
      }
    },
    { delay: delayMs, denied: mode === 'denied' },
  )
}

/** 勾选首屏「我已年满 18 岁」（DATA §11.2 第 1 步） */
export const ageCheckbox = (page: Page) => page.getByRole('checkbox', { name: '我已年满 18 岁' })

/**
 * V1.4-5：在当前 `/login` 页完成登录进入主壳（已取消游客「先逛逛」）：
 * - local 档：勾选 18 岁并点 D3「本机演示账号一键登录」（走真实注册契约，分配正式引力号）；
 * - api 档：走邮箱验证码注册正式账号（Mailpit 取码）。
 */
export async function confirmAndEnter(page: Page): Promise<void> {
  if (isApiScope()) {
    const loginPage = page.getByTestId('login-page')
    await expect(loginPage).toBeVisible({ timeout: 10_000 })
    await fillAuthDrawer(loginPage)
    const age = loginPage.getByTestId('auth-age-checkbox')
    if ((await age.count()) > 0 && !(await age.isChecked())) await age.check()
    await loginPage.getByTestId('auth-submit-button').click()
    await expect(loginPage).toHaveCount(0, { timeout: 15_000 })
    return
  }
  // 退出后若上一条 toast 正处于退场动画，先等其消失，避免遮挡手机端底部 18 岁勾选框
  await expect(toasts(page)).toHaveCount(0)
  await ageCheckbox(page).check()
  await page.getByTestId('login-demo-account').click()
}

/** 打开首屏并登录进入主壳（local 走 D3 一键演示正式账号，api 走邮箱 OTP 正式账号），返回点击登录时刻（ms） */
export async function enter(page: Page): Promise<number> {
  if (isApiScope()) {
    const clickedAt = Date.now()
    await enterAsRegistered(page)
    return clickedAt
  }
  await page.goto('/')
  const button = page.getByTestId('login-demo-account')
  await expect(button).toBeVisible({ timeout: 10_000 })
  await ageCheckbox(page).check()
  const clickedAt = Date.now()
  await button.click()
  return clickedAt
}

/** GS_E2E_SCOPE=api 时浏览器连本机 Docker 后端（验证码走 Mailpit） */
export const isApiScope = (): boolean => process.env.GS_E2E_SCOPE === 'api'
const MAILPIT = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '')

let identitySeq = 0
/** 本进程内不冲突的大陆手机号（199 + 8 位）：进程号 + 时间 + 序号混合，跨 worker 也基本不撞 */
export function uniquePhone(): string {
  identitySeq += 1
  const n = (process.pid * 7919 + Date.now() + identitySeq * 104_729) % 100_000_000
  return `199${String(n).padStart(8, '0')}`
}
/** 本进程内不冲突的邮箱（.test 保留域，只投递到本机 Mailpit） */
export function uniqueEmail(prefix = 'e2e'): string {
  identitySeq += 1
  return `${prefix}-${process.pid}-${Date.now().toString(36)}-${identitySeq}@gs-e2e.test`
}

/** api 模式：从本机 Mailpit 取最近一封发给 email 的 6 位验证码 */
export async function otpFromMailpit(email: string, after = 0): Promise<string> {
  const target = email.toLowerCase()
  let code = ''
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${target}`)}&limit=5`)
        if (!res.ok) return ''
        const list = (await res.json()) as { messages?: { ID: string; Created?: string }[] }
        const msg = list.messages?.find((m) => !after || Date.parse(m.Created ?? '') >= after - 1000)
        if (!msg) return ''
        const detail = (await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json()) as { Subject?: string; Text?: string }
        code = /\b(\d{6})\b/.exec(`${detail.Subject ?? ''} ${detail.Text ?? ''}`)?.[1] ?? ''
        return code
      },
      { timeout: 15_000 },
    )
    .toMatch(/^\d{6}$/)
  return code
}

/**
 * V1.3-5 api 模式：本机 Docker 以 SMS_MODE=mock 启动时，验证码只写进 api 容器日志（相当于手机号版 Mailpit）。
 * 按号码后 4 位 + 发码时间从 `docker compose logs api` 里取最近一条；日志本身只含尾号不含完整号码。
 */
export async function otpFromSmsMockLog(phone: string, after: number, purpose = 'login_or_register'): Promise<string> {
  const { execFileSync } = await import('node:child_process')
  const tail = phone.slice(-4)
  const since = new Date(after - 2000).toISOString()
  let code = ''
  await expect
    .poll(
      () => {
        const out = execFileSync('docker', ['compose', 'logs', 'api', '--since', since, '--no-log-prefix'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        })
        for (const line of out.split('\n').reverse()) {
          if (!line.includes('SMS_MOCK')) continue
          try {
            const row = JSON.parse(line) as { phoneTail?: string; purpose?: string; code?: string }
            if (row.phoneTail === tail && row.purpose === purpose && /^\d{6}$/.test(row.code ?? '')) {
              code = row.code!
              return code
            }
          } catch {
            // 非 JSON 行忽略
          }
        }
        return ''
      },
      { timeout: 15_000 },
    )
    .toMatch(/^\d{6}$/)
  return code
}

/**
 * 在已打开的登录页（`/login`）或账号抽屉（`AuthDrawer`）里切到指定方式，以输入框 type 落定为准。
 * api 模式登录页在 `/api/config/public` 返回前展示等高占位（零闪帧），需等待入口按钮出现再点。
 */
export async function chooseAuthProvider(container: Locator, provider: 'phone' | 'email'): Promise<void> {
  const step = await container.getAttribute('data-step')
  if (step === 'entry') {
    const entry = container.getByTestId(provider === 'email' ? 'login-entry-email' : 'login-entry-phone')
    await expect(entry).toBeVisible({ timeout: 10_000 })
    await entry.click()
  } else {
    const tab = container.getByTestId(provider === 'email' ? 'auth-tab-email' : 'auth-tab-phone')
    if ((await tab.count()) > 0) await tab.click({ timeout: 3_000 }).catch(() => {})
  }
  await expect(container.getByTestId('auth-identifier-input')).toHaveAttribute(
    'type',
    provider === 'email' ? 'email' : 'tel',
    { timeout: 10_000 },
  )
}

/**
 * 在已打开的验证码登录 / 升级抽屉里完成「填账号 → 取码 → 填码」（不提交）。
 * local：手机号 + 本机演示码；api：邮箱 + Mailpit 取码（手机号需 Docker SMS_MODE=mock，从 api 日志取码）。返回实际使用的账号。
 */
export async function fillAuthDrawer(
  drawer: Locator,
  opts: { provider?: 'phone' | 'email'; identifier?: string } = {},
): Promise<{ provider: 'phone' | 'email'; identifier: string }> {
  const provider = opts.provider ?? (isApiScope() ? 'email' : 'phone')
  const identifier = opts.identifier ?? (provider === 'email' ? uniqueEmail() : uniquePhone())
  await chooseAuthProvider(drawer, provider)
  await drawer.getByTestId('auth-identifier-input').fill(identifier)
  const sentAt = Date.now()
  await drawer.getByTestId('auth-send-code').click()
  if (isApiScope()) {
    const otp = provider === 'email' ? await otpFromMailpit(identifier, sentAt) : await otpFromSmsMockLog(identifier, sentAt)
    await drawer.getByTestId('auth-code-input').fill(otp)
  } else {
    await expect(drawer.getByTestId('auth-demo-code')).toBeVisible()
    await drawer.getByTestId('auth-fill-demo-code').click()
  }
  return { provider, identifier }
}

export interface RegisteredEntry {
  provider: 'phone' | 'email'
  identifier: string
  sliceId?: string
}

/**
 * 以正式账号进入（V1.4-4 全屏 `/login` 入口）：走真实全屏登录页，
 * 新账号验证码注册（勾年满 18 岁），不加任何生产后门。进入后落在目标路径（默认「附近」）。
 * - local：手机号 + 本机演示码；api：唯一邮箱 + Mailpit。
 * - opts.identifier 指定账号时可用于「再次登录同一账号」。
 */
export async function enterAsRegistered(
  page: Page,
  opts: { provider?: 'phone' | 'email'; identifier?: string; path?: string } = {},
): Promise<RegisteredEntry> {
  await page.goto(opts.path ?? '/')
  const loginPage = page.getByTestId('login-page')
  await expect(loginPage).toBeVisible({ timeout: 10_000 })
  const used = await fillAuthDrawer(loginPage, opts)
  const age = loginPage.getByTestId('auth-age-checkbox')
  if ((await age.count()) > 0 && !(await age.isChecked())) await age.check()
  await loginPage.getByTestId('auth-submit-button').click()
  await expect(loginPage).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByRole('navigation', { name: '主导航' }).first()).toBeVisible({ timeout: 15_000 })
  return used
}

/** 导航上的信号橙「发起」按钮（手机底栏 / 平板图标栏 / 电脑左栏，只有一个可见） */
export const composeButton = (page: Page): Locator => page.getByRole('button', { name: '发起', exact: true })
export const composeSheet = (page: Page): Locator => page.getByTestId('compose-action-sheet')

/** 「发起」→ 双选面板「发起信号」→ 等发起抽屉打开（兼容草稿恢复到第 ② 步及跨步操作）；返回抽屉 dialog */
export async function openEmitSignal(page: Page): Promise<Locator> {
  await composeButton(page).click()
  await expect(composeSheet(page)).toBeVisible()
  await page.getByTestId('compose-action-signal').click()
  await expect(composeSheet(page)).toHaveCount(0)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

/** 「发起」→「发广场帖子」→ 跳 /plaza 并等发帖抽屉 PostComposer 打开 */
export async function openComposePost(page: Page): Promise<Locator> {
  await composeButton(page).click()
  await expect(composeSheet(page)).toBeVisible()
  await page.getByTestId('compose-action-post').click()
  const composer = page.getByTestId('post-composer')
  await expect(composer).toBeVisible({ timeout: 10_000 })
  return composer
}

/**
 * 在页面里直接调本机内存 store（dev server 下 /src/data/index.ts 单例），用于 seed「对方」与模拟对方动作。
 * V1.3-3 游客只读：seed 进来的非演示访客默认是游客，后续以它们身份 respond / accept / 发消息会被 auth_required 拦下，
 * 所以 method='seed' 时顺手把非演示访客走公开契约 sendAuthCode('upgrade') → upgradeGuestAccount 原地升级
 * （与 tests/support/auth-helper.ts 同一做法，零生产后门；访客 id 不变）。
 */
export async function storeCall<T = unknown>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ({ method, args }) => {
      const url =
        performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/data\/index\.ts/.test(n)) ??
        '/src/data/index.ts'
      type Fn = (...a: unknown[]) => unknown
      const mod = (await import(/* @vite-ignore */ url)) as { store: Record<string, Fn> }
      const store = mod.store
      const result = store[method]!(...args)
      if (method === 'seed') {
        const input = (args[0] ?? {}) as { visitors?: Array<{ id: string; isDemo?: boolean }> }
        for (const v of input.visitors ?? []) {
          if (v.isDemo) continue
          const acc = store.getAccount!(v.id) as { isRegistered?: boolean } | null
          if (acc?.isRegistered) continue
          store.ensureVisitor!({ id: v.id, ageConfirmedAt: '2026-01-01T00:00:00.000Z' })
          const email = `${v.id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'v'}.peer@gs-e2e.example.com`
          const sent = store.sendAuthCode!({ visitorId: v.id, provider: 'email', identifier: email, purpose: 'upgrade' }) as {
            demoCode?: string
          }
          store.upgradeGuestAccount!(v.id, { provider: 'email', identifier: email, code: sent.demoCode })
        }
      }
      return JSON.parse(JSON.stringify(result ?? null))
    },
    { method, args },
  )
}

export async function readLocalStorage(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {}
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key !== null) out[key] = localStorage.getItem(key) ?? ''
    }
    return out
  })
}

/** 当前列表的 [正文, 地标] 对（正文 = note || placeLabel） */
export async function rowTexts(page: Page): Promise<{ message: string; landmark: string }[]> {
  return rows(page).evaluateAll((items) =>
    items.map((li) => {
      const article = li.querySelector('article')
      // 卡片结构（M3-1 设计返工后）：切片头 div → 主句 p（text-base）→ 元信息 p（第一项 .meta-item 是地标）
      const message = article?.querySelector('p.text-base')?.textContent ?? ''
      const landmark = article?.querySelector('.meta-item')?.textContent ?? ''
      return { message: message.trim(), landmark: landmark.trim() }
    }),
  )
}

/**
 * 隐私检查（§9.2 / §9.5）：
 * 1) localStorage 只有 §9.5 的键；sessionStorage 只有 gs.meSignalsTab；无 cookie；
 * 2) gs.origin 是已知 placeId，或带 snapped:true 的 200m 网格不动点；
 * 3) DOM（含属性）与 URL 不出现精确坐标数字串，也不出现网格坐标；
 * 4) 可见文本里没有「像经纬度」的高精度数字。
 */
export async function assertPrivacy(
  page: Page,
  precise: { latitude: number; longitude: number } = PRECISE,
  /** 本用例输入过的明文口令（登录密码等）：不得出现在任何存储、DOM 或 URL 里 */
  secrets: readonly string[] = [],
) {
  const ls = await readLocalStorage(page)
  for (const key of Object.keys(ls)) {
    const allowed = ALLOWED_KEYS.some((k) => key === k || (k.endsWith('.') && key.startsWith(k)))
    expect(allowed, `多余的 localStorage 键 ${key}`).toBe(true)
  }
  const session = await page.evaluate(() => {
    const out: Record<string, string> = {}
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i)
      if (key !== null) out[key] = sessionStorage.getItem(key) ?? ''
    }
    return out
  })
  for (const [key, value] of Object.entries(session)) {
    expect((ALLOWED_SESSION_KEYS as readonly string[]).includes(key), `多余的 sessionStorage 键 ${key}`).toBe(true)
    if (key === 'gs.meSignalsTab') expect(['live', 'history'], `${key} 值非法`).toContain(value)
  }
  expect(await page.context().cookies()).toEqual([])

  // V1.1-6b 设备级设置：值只允许枚举，不含坐标与凭证
  for (const [key, raw] of Object.entries(ls)) {
    if (!key.startsWith('gs.settings.')) continue
    if (key === 'gs.settings.theme') expect(['light', 'dark'], `${key} 值非法`).toContain(raw)
    else if (key === 'gs.settings.motion') expect(raw, `${key} 值非法`).toBe('reduce')
    else if (key === 'gs.settings.videoMuted') expect(['0', '1'], `${key} 值非法`).toContain(raw)
    else expect.soft(false, `未登记的设置键 ${key}`).toBe(true)
  }
  for (const secret of secrets) {
    for (const [key, raw] of Object.entries({ ...ls, ...session })) {
      expect(raw, `${key} 含明文口令`).not.toContain(secret)
    }
  }

  const forbidden = [String(precise.latitude), String(precise.longitude)]
  const originRaw = ls['gs.origin']
  if (originRaw !== undefined) {
    const origin = JSON.parse(originRaw) as Record<string, unknown>
    if ('placeId' in origin) {
      expect(Object.keys(origin)).toEqual(['placeId'])
      expect(PLACES.map((p) => p.id)).toContain(origin.placeId)
    } else {
      expect(Object.keys(origin).sort()).toEqual(['lat', 'lng', 'snapped'])
      expect(origin.snapped).toBe(true)
      const lat = origin.lat as number
      const lng = origin.lng as number
      const fixed = snapToGrid(lat, lng, 200)
      expect(Math.abs(fixed.lat - lat)).toBeLessThan(1e-9)
      expect(Math.abs(fixed.lng - lng)).toBeLessThan(1e-9)
      // 网格值也不应出现在界面上
      forbidden.push(String(lat), String(lng), lat.toFixed(5), lng.toFixed(5))
    }
  }
  for (const [key, raw] of Object.entries(ls)) {
    if (!key.startsWith('gs.localSession.')) continue
    const session = JSON.parse(raw) as { signals?: Array<Record<string, unknown>> }
    if (!Array.isArray(session.signals)) continue
    for (const signal of session.signals) {
      expect(typeof signal.lat, `${key} 信号 lat 须为数字`).toBe('number')
      expect(typeof signal.lng, `${key} 信号 lng 须为数字`).toBe('number')
      const lat = signal.lat as number
      const lng = signal.lng as number
      const fixed = snapToGrid(lat, lng, 200)
      expect(Math.abs(fixed.lat - lat), `${key} 信号 lat 未经 200m 网格吸附`).toBeLessThan(1e-9)
      expect(Math.abs(fixed.lng - lng), `${key} 信号 lng 未经 200m 网格吸附`).toBeLessThan(1e-9)
      expect(lat, `${key} 信号 lat 命中精确纬度`).not.toBe(precise.latitude)
      expect(lng, `${key} 信号 lng 命中精确经度`).not.toBe(precise.longitude)
      forbidden.push(String(lat), String(lng), lat.toFixed(5), lng.toFixed(5))
    }
  }
  const accountsRaw = ls['gs.accounts']
  if (accountsRaw !== undefined) {
    expect(accountsRaw, 'gs.accounts 含坐标字段').not.toMatch(
      /"(lat|lng|latGrid|lngGrid|latitude|longitude|coordinate|coordinates|origin)":/,
    )
    expect(accountsRaw, 'gs.accounts 含明文凭证或验证码字段').not.toMatch(
      /"(phone|email|identifier|rawIdentifier|code|demoCode|password|secret|token|visitorKey)":/,
    )
    const parsedAccounts = JSON.parse(accountsRaw) as unknown
    expect(Array.isArray(parsedAccounts), 'gs.accounts 须为数组').toBe(true)
    const sanitizedForScan = accountsRaw
      .replace(/"identifierHash":"[0-9a-f]{64}"/g, '"identifierHash":"<sha256>"')
      // pbkdf2 盐 / 摘要是随机十六进制，偶发出现 11 位纯数字串会被手机号正则误报
      .replace(/"passwordHash":"pbkdf2-sha256\$\d+\$[0-9a-f]+\$[0-9a-f]+"/g, '"passwordHash":"<pbkdf2>"')
      .replace(/"id":"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"/g, '"id":"<uuid>"')
    expect(sanitizedForScan, 'gs.accounts 含明文手机号').not.toMatch(/(?<!\d)1[3-9]\d{9}(?!\d)/)
    // 检查未脱敏邮箱：任何包含 @ 的词段（非 *** 脱敏形式）都不应出现
    const emailTokens = sanitizedForScan.match(/[A-Za-z0-9._%+*+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []
    for (const token of emailTokens) {
      expect(token, `gs.accounts 含未脱敏邮箱 ${token}`).toMatch(/^[^@\s]\*\*\*[^@\s]?@/)
    }
    for (const rec of parsedAccounts as Array<{ identities?: Array<{ provider?: string; identifierHash?: string; maskedIdentifier?: string }> }>) {
      if (!Array.isArray(rec.identities)) continue
      for (const ident of rec.identities) {
        expect(ident.identifierHash, 'identifierHash 须为 64 位小写 SHA-256').toMatch(/^[0-9a-f]{64}$/)
        if (ident.provider === 'phone') {
          expect(ident.maskedIdentifier, '手机号须脱敏').toMatch(/^1[3-9]\d\*{4}\d{4}$/)
        } else if (ident.provider === 'email') {
          expect(ident.maskedIdentifier, '邮箱须脱敏').toMatch(/^[^@\s]\*\*\*[^@\s]?@[^@\s]+\.[^@\s]+$/)
        }
      }
    }
  }
  const followsRaw = ls['gs.follows']
  if (followsRaw !== undefined) {
    expect(followsRaw, 'gs.follows 含坐标字段').not.toMatch(
      /"(lat|lng|latGrid|lngGrid|latitude|longitude|coordinate|coordinates|origin)":/,
    )
    expect(followsRaw, 'gs.follows 含明文凭证或验证码字段').not.toMatch(
      /"(phone|email|identifier|identifierHash|rawIdentifier|code|demoCode|password|secret|token|visitorKey)":/,
    )
    const parsedFollows = JSON.parse(followsRaw) as unknown
    expect(Array.isArray(parsedFollows), 'gs.follows 须为数组').toBe(true)
    for (const rec of parsedFollows as Array<Record<string, unknown>>) {
      expect(Object.keys(rec).sort(), 'gs.follows 记录只允许 3 键').toEqual(['createdAt', 'followeeId', 'followerId'])
      expect(typeof rec.followerId).toBe('string')
      expect(typeof rec.followeeId).toBe('string')
      expect(rec.followerId).not.toBe(rec.followeeId)
      expect(String(rec.followerId).startsWith('demo-')).toBe(false)
      expect(typeof rec.createdAt).toBe('string')
      expect(Number.isNaN(Date.parse(String(rec.createdAt)))).toBe(false)
    }
  }
  const dmRaw = ls['gs.dm']
  if (dmRaw !== undefined) {
    expect(dmRaw, 'gs.dm 含坐标字段').not.toMatch(
      /"(lat|lng|latGrid|lngGrid|latitude|longitude|coordinate|coordinates|origin)":/,
    )
    expect(dmRaw, 'gs.dm 含明文凭证或验证码字段').not.toMatch(
      /"(phone|email|identifier|identifierHash|rawIdentifier|code|demoCode|password|secret|token|visitorKey)":/,
    )
    const parsedDm = JSON.parse(dmRaw) as Record<string, unknown>
    expect(typeof parsedDm === 'object' && parsedDm !== null && !Array.isArray(parsedDm), 'gs.dm 须为对象').toBe(true)
    expect(Array.isArray(parsedDm.conversations), 'gs.dm.conversations 须为数组').toBe(true)
  }
  for (const [key, raw] of Object.entries(ls)) {
    if (!key.startsWith('gs.privacy.')) continue
    expect(raw, `${key} 含坐标字段`).not.toMatch(
      /"(lat|lng|latGrid|lngGrid|latitude|longitude|coordinate|coordinates|origin)":/,
    )
    expect(raw, `${key} 含明文凭证或验证码字段`).not.toMatch(
      /"(phone|email|identifier|identifierHash|rawIdentifier|code|demoCode|password|secret|token|visitorKey)":/,
    )
    const parsedPrivacy = JSON.parse(raw) as unknown
    expect(
      typeof parsedPrivacy === 'object' && parsedPrivacy !== null && !Array.isArray(parsedPrivacy),
      `${key} 须为对象`,
    ).toBe(true)
    const rec = parsedPrivacy as Record<string, unknown>
    const allowedKeys = Object.keys(rec).filter((k) => k !== 'personalizeEnabled').sort()
    expect(allowedKeys, `${key} 只允许 hideFollowLists 与 hideFromNicknameSearch（及可选 personalizeEnabled）`).toEqual([
      'hideFollowLists',
      'hideFromNicknameSearch',
    ])
    expect(typeof rec.hideFollowLists, `${key}.hideFollowLists 须为布尔值`).toBe('boolean')
    expect(typeof rec.hideFromNicknameSearch, `${key}.hideFromNicknameSearch 须为布尔值`).toBe('boolean')
    if ('personalizeEnabled' in rec) {
      expect(typeof rec.personalizeEnabled, `${key}.personalizeEnabled 须为布尔值`).toBe('boolean')
    }
  }
  for (const [key, raw] of Object.entries(ls)) {
    if (!key.startsWith('gs.footprint.') && !key.startsWith('gs.postViews.') && !key.startsWith('gs.systemNotify.')) continue
    expect(raw, `${key} 含坐标字段`).not.toMatch(
      /"(lat|lng|latGrid|lngGrid|latitude|longitude|coordinate|coordinates|origin|place|placeId|placeLabel|landmark|text|message)":/,
    )
    expect(raw, `${key} 含明文凭证或验证码字段`).not.toMatch(
      /"(phone|email|identifier|identifierHash|rawIdentifier|code|demoCode|password|secret|token|visitorKey)":/,
    )
    expect(raw, `${key} 含疑似经纬度的高精度数字`).not.toMatch(/(?<![\d.])-?\d{1,3}\.\d{4,}(?![\d.])/)
    const parsed = JSON.parse(raw) as unknown
    if (key.startsWith('gs.systemNotify.')) expect(parsed, `${key} 只存布尔`).toBe(true)
    else if (key.startsWith('gs.postViews.')) {
      expect(Array.isArray(parsed), `${key} 须为数组`).toBe(true)
      for (const rec of parsed as Array<Record<string, unknown>>) expect(Object.keys(rec).sort()).toEqual(['at', 'postId'])
    } else {
      const state = parsed as { meetups?: Array<Record<string, unknown>>; achievements?: Array<Record<string, unknown>> }
      for (const m of state.meetups ?? []) {
        expect(Object.keys(m).sort(), `${key} 碰面记录键`).toEqual(
          ['id', 'initiatorId', 'metAt', 'responderId', 'signalId', 'slice', 'sourcePostId'],
        )
      }
      for (const a of state.achievements ?? []) expect(Object.keys(a).sort(), `${key} 成就记录键`).toEqual(['key', 'unlockedAt'])
    }
  }
  for (const value of Object.values(ls)) {
    expect(value).not.toContain(String(precise.latitude))
    expect(value).not.toContain(String(precise.longitude))
  }

  const html = await page.content()
  const url = page.url()
  for (const secret of secrets) {
    expect(html, 'DOM 出现明文口令').not.toContain(secret)
    expect(url, 'URL 出现明文口令').not.toContain(secret)
  }
  for (const needle of forbidden) {
    expect(html, `DOM 出现坐标 ${needle}`).not.toContain(needle)
    expect(url, `URL 出现坐标 ${needle}`).not.toContain(needle)
  }
  const text = await page.evaluate(() => document.body.innerText)
  expect(text, '可见文本出现疑似经纬度').not.toMatch(/\b(?:[1-9]\d?|1[0-7]\d)\.\d{4,}\b/)
}

/** 截图：设 GS_REPORT_DATE 时归档到 reports/e2e-<日期>/<名>-<project>.png，否则写 test-results/ */
export async function shot(page: Page, testInfo: TestInfo, name: string, fullPage = false): Promise<string> {
  const file = `${name}-${testInfo.project.name}.png`
  const dir = e2eArchiveDir()
  const target = dir ? path.join(dir, file) : testInfo.outputPath(file)
  await page.screenshot({ path: target, fullPage })
  return target
}

/** 记录计时：控制台输出（便于汇总进报告）+ 用例注解 */
export function recordTiming(testInfo: TestInfo, label: string, ms: number): void {
  testInfo.annotations.push({ type: 'timing', description: `${label}=${ms}ms` })
  console.log(`[timing][${testInfo.project.name}] ${label} = ${ms} ms`)
}

/**
 * 位置抽屉的城市选择：现为 group「城市」+ button(aria-pressed)，前端将改为 radiogroup「城市」+ radio。
 * 选择器集中在这里，两种形态都能用。
 */
export function cityOption(page: Page, city: string): Locator {
  return page
    .getByRole('dialog')
    .locator('[aria-label="城市"]')
    .locator('button, [role="radio"]')
    .filter({ hasText: new RegExp(`^${city}$`) })
}

export async function expectCitySelected(page: Page, city: string): Promise<void> {
  const option = cityOption(page, city)
  await expect(option).toHaveCount(1)
  await expect
    .poll(async () => (await option.getAttribute('aria-pressed')) === 'true' || (await option.getAttribute('aria-checked')) === 'true')
    .toBe(true)
}

/** 抽屉里「当前位置」分块，前端将改名「定位」 */
export const currentBlock = (page: Page): Locator => page.getByRole('dialog').getByRole('region', { name: /^(当前位置|定位)$/ })

/** 位置抽屉：先点城市，再点该城分组里的地点短名 */
export async function pickPlace(page: Page, city: string, shortName: string): Promise<void> {
  await cityOption(page, city).click()
  await page.getByRole('dialog').getByRole('region', { name: '按城市推荐' }).getByRole('button', { name: shortName, exact: true }).click()
}
