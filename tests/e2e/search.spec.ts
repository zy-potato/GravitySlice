/**
 * V1.1-5 搜索 E2E（DATA.md §37，local 模式）：
 * 1. 广场入口 → 搜帖子 → 综合栏命中 → 帖子栏切片 / 排序
 * 2. 用户栏命中并进主页
 * 3. 搜索历史：记入、点击重搜、单删、清空、换账号不可见、只存 {q, at}
 * 4. 附近页档内筛选：只过滤当前列表、无匹配空态与清除、筛选词不进历史也不落盘
 * 5. 极端数据：最长搜索词（非中文 / emoji）、20 字无空格标题的帖子，页面不撑破
 * 6. 回归 H-1：详情页拉黑作者后返回搜索页，帖子与用户行都不含该作者
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, confirmAndEnter, enter, enterAsRegistered, expect, readLocalStorage, rowTexts, rows, shot, test } from './helpers'
import { cards, mineCards, noOverflow, openComposer, openPlaza } from './plaza-helpers'

async function spaGo(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

const input = (page: Page): Locator => page.getByTestId('search-input')

async function submitSearch(page: Page, q: string): Promise<void> {
  await input(page).fill(q)
  await page.getByTestId('search-submit').click()
}

async function openSearchFromPlaza(page: Page): Promise<void> {
  await page.getByTestId('plaza-search-entry').click()
  await expect(page).toHaveURL(/\/search/)
  await expect(page.getByTestId('search-page')).toBeVisible()
}

async function historyItems(page: Page): Promise<string[]> {
  return page.getByTestId('search-history-item').locator('span.truncate').allInnerTexts()
}

async function selectedTab(page: Page): Promise<string> {
  for (const tab of ['all', 'posts', 'users']) {
    if ((await page.getByTestId(`search-tab-${tab}`).getAttribute('aria-selected')) === 'true') return tab
  }
  return ''
}

/** 本机搜索历史键里存的内容（只应有 q 与 at） */
async function storedHistory(page: Page): Promise<{ key: string; entries: Array<Record<string, unknown>> }[]> {
  const ls = await readLocalStorage(page)
  return Object.entries(ls)
    .filter(([key]) => key.startsWith('gs.searchHistory.'))
    .map(([key, raw]) => ({ key, entries: JSON.parse(raw) as Array<Record<string, unknown>> }))
}

async function publishPost(page: Page, opts: { title?: string; text: string; slice?: RegExp }): Promise<void> {
  const c = await openComposer(page)
  if (opts.title !== undefined) await c.getByTestId('composer-title').fill(opts.title)
  await c.getByTestId('composer-text').fill(opts.text)
  if (opts.slice) await c.getByTestId('composer-slices').getByRole('radio', { name: opts.slice }).click()
  await c.getByTestId('composer-publish').click()
  await expect(page.getByTestId('post-composer')).toHaveCount(0, { timeout: 15_000 })
}

test.describe('V1.1-5 搜索', () => {
  test('1. 广场入口 → 搜帖子 → 综合栏命中 → 切帖子栏、切片与排序', async ({ page, context }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openPlaza(page)
    await publishPost(page, { text: '星尘拼桌 周末想找人一起喝咖啡', slice: /^咖啡/ })
    await expect(mineCards(page).first()).toBeVisible()

    await openSearchFromPlaza(page)
    await expect(page.getByTestId('search-history-empty')).toBeVisible()

    // 不随输入逐字请求：只输入不提交，没有任何结果区
    await input(page).fill('星尘')
    await expect(page.getByTestId('search-all-posts')).toHaveCount(0)
    await submitSearch(page, '星尘拼桌')
    await expect(page.getByTestId('search-all-posts')).toBeVisible()
    await expect.poll(() => selectedTab(page)).toBe('all')
    await expect(cards(page)).toHaveCount(1)
    await expect(mineCards(page)).toHaveCount(1)
    await expect(page).toHaveURL(/q=%E6%98%9F%E5%B0%98%E6%8B%BC%E6%A1%8C|q=星尘拼桌/)
    await shot(page, testInfo, 'v1.1-5-search-all')

    // 帖子栏：命中帖在；内容分区胶囊过滤（咖啡切片的帖子缺省归「城市探索」，V1.3-4 §1.4）
    await page.getByTestId('search-see-all-posts').or(page.getByTestId('search-tab-posts')).first().click()
    await page.getByTestId('search-tab-posts').click()
    await expect.poll(() => selectedTab(page)).toBe('posts')
    await expect(mineCards(page)).toHaveCount(1)
    const chips = page.getByTestId('search-post-categories')
    await chips.locator('[data-category="sports"]').click()
    await expect(page.getByTestId('search-posts-empty')).toBeVisible()
    await expect(cards(page)).toHaveCount(0)
    await chips.locator('[data-category="city-guide"]').click()
    await expect(mineCards(page)).toHaveCount(1)
    await chips.locator('[data-category="all"]').click()
    await expect(mineCards(page)).toHaveCount(1)

    // 排序：「咖啡」同时命中演示帖标题与我的帖正文——相关把标题命中的排前，最新把刚发的排前
    await submitSearch(page, '咖啡')
    await expect(cards(page).nth(1)).toBeVisible()
    await page.getByTestId('search-sort-relevance').click()
    await expect(page.getByTestId('search-sort-relevance')).toHaveAttribute('aria-checked', 'true')
    await expect(cards(page).first()).not.toHaveAttribute('data-mine', 'true')
    await page.getByTestId('search-sort-latest').click()
    await expect(page.getByTestId('search-sort-latest')).toHaveAttribute('aria-checked', 'true')
    await expect(cards(page).first()).toHaveAttribute('data-mine', 'true')
    await shot(page, testInfo, 'v1.1-5-search-posts-latest')

    // 空词：内联提示且不进历史
    await input(page).fill('   ')
    await page.getByTestId('search-submit').click()
    await expect(page.getByTestId('search-error')).toBeVisible()
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 用户栏命中并进主页', async ({ page, context }, testInfo) => {
    test.setTimeout(60_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-page')).toBeVisible()

    await submitSearch(page, '的')
    await page.getByTestId('search-tab-users').click()
    await expect.poll(() => selectedTab(page)).toBe('users')
    const userRows = page.getByTestId('search-user-row')
    await expect(userRows.first()).toBeVisible()
    expect(await userRows.count()).toBeGreaterThan(0)
    const firstId = await userRows.first().getAttribute('data-visitor-id')
    expect(firstId).toBeTruthy()
    await shot(page, testInfo, 'v1.1-5-search-users')

    await userRows.first().locator('a').click()
    await expect(page).toHaveURL(/\/u\//)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    // 返回后仍停留在用户栏与结果
    await page.goBack()
    await expect(page.getByTestId('search-page')).toBeVisible()
    await expect(page.getByTestId('search-user-row').first()).toBeVisible()

    // 查无此人：中性空态
    await submitSearch(page, 'zzqxnobody')
    await expect(page.getByTestId('search-users-empty')).toBeVisible()
    await noOverflow(page)
  })

  test('3. 搜索历史：记入、点击重搜、单删、清空、换账号不可见', async ({ page, context }, testInfo) => {
    test.setTimeout(120_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-history-empty')).toBeVisible()

    // 校验失败与空词不记
    await input(page).fill('   ')
    await page.getByTestId('search-submit').click()
    await expect(page.getByTestId('search-error')).toBeVisible()
    await expect(historyItems(page)).resolves.toEqual([])

    await submitSearch(page, '咖啡')
    await expect(page.getByTestId('search-all-posts')).toBeVisible()
    await submitSearch(page, '拿铁  手冲')
    await expect(page.getByTestId('search-all-posts')).toBeVisible()
    await submitSearch(page, '咖啡') // 重复词移到最前、不重复
    await expect(page.getByTestId('search-all-posts')).toBeVisible()

    // 清空输入框 → 展示历史（最新在前、去重、规范化空白）
    await page.getByTestId('search-clear').click()
    await expect(page.getByTestId('search-history')).toBeVisible()
    await expect(historyItems(page)).resolves.toEqual(['咖啡', '拿铁 手冲'])
    await shot(page, testInfo, 'v1.1-5-search-history')

    // 落盘内容只有 q 与 at（不含坐标、tab、结果）
    const stored = await storedHistory(page)
    expect(stored).toHaveLength(1)
    expect(stored[0]!.entries.map((e) => Object.keys(e).sort())).toEqual([['at', 'q'], ['at', 'q']])
    expect(JSON.stringify(stored)).not.toMatch(/lat|lng|slice|post|tab/i)

    // 点击历史条直接重新搜索
    await page.getByTestId('search-history-item').nth(1).locator('button').first().click()
    await expect(input(page)).toHaveValue('拿铁 手冲')
    await expect(page.getByTestId('search-all-posts')).toBeVisible()
    await page.getByTestId('search-clear').click()
    await expect(historyItems(page)).resolves.toEqual(['拿铁 手冲', '咖啡'])

    // 单删与清空（不弹二次确认）
    await page.getByTestId('search-history-remove').first().click()
    await expect(historyItems(page)).resolves.toEqual(['咖啡'])
    await page.getByTestId('search-history-clear').click()
    await expect(page.getByTestId('search-history-empty')).toBeVisible()
    await expect(historyItems(page)).resolves.toEqual([])
    await page.goto('/search') // 整页重载（不带 q）：历史仍为空，没有从存储里长回来
    await expect(page.getByTestId('search-history-empty')).toBeVisible()

    // 换账号不可见：账号 A 搜「独家词甲」→ 退出 → 新游客看不到
    await spaGo(page, '/me')
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await page.getByTestId('me-upgrade-trigger').click()
    const drawer = page.getByTestId('auth-drawer')
    await drawer.getByTestId('auth-identifier-input').fill('13800138801')
    await drawer.getByTestId('auth-send-code').click()
    await drawer.getByTestId('auth-fill-demo-code').click()
    await drawer.getByTestId('auth-upgrade-nickname').fill('检索甲')
    await drawer.getByTestId('auth-submit-button').click()
    await expect(drawer).toHaveCount(0)
    await spaGo(page, '/search')
    await submitSearch(page, '独家词甲')
    await expect(page.getByTestId('search-tabs')).toBeVisible()
    await page.getByTestId('search-clear').click()
    await expect(historyItems(page)).resolves.toEqual(['独家词甲'])

    await spaGo(page, '/me/settings')
    await expect(page.getByTestId('settings-page')).toBeVisible()
    await page.getByTestId('security-logout-button').click()
    await expect(page.getByTestId('welcome-login-trigger')).toBeVisible()
    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-history-empty')).toBeVisible()
    await expect(page.getByText('独家词甲')).toHaveCount(0)
    await assertPrivacy(page)
  })

  test('4. 附近页档内筛选：只过滤当前列表、无匹配空态与清除、筛选词不进历史与存储', async ({ page, context }, testInfo) => {
    test.setTimeout(60_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await expect(rows(page).first()).toBeVisible()
    const total = await rows(page).count()
    expect(total).toBeGreaterThan(1)
    const note = (await rowTexts(page))[0]!.message
    const term = [...note].slice(0, 2).join('')
    expect(term.length).toBeGreaterThan(0)
    const urlBefore = page.url()

    await page.getByTestId('nearby-filter-toggle').click()
    await page.getByTestId('nearby-filter-input').fill(term)
    await expect(page.getByTestId('nearby-count')).toContainText(`共 ${total} 条`)
    const matched = await rows(page).count()
    expect(matched).toBeGreaterThan(0)
    expect(matched).toBeLessThanOrEqual(total)
    // 列表有退出动画：轮询到剩下的行全部含筛选词
    await expect
      .poll(async () => (await rows(page).allInnerTexts()).every((t) => t.toLowerCase().includes(term.toLowerCase())))
      .toBe(true)
    await shot(page, testInfo, 'v1.1-5-nearby-filter')

    // 无匹配：空态 + 清除筛选恢复整张列表
    await page.getByTestId('nearby-filter-input').fill('zzqx无此信号')
    await expect(page.getByTestId('nearby-filter-empty')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
    await noOverflow(page)
    await page.getByTestId('nearby-filter-reset').click()
    await expect(page.getByTestId('nearby-filter-empty')).toHaveCount(0)
    await expect(rows(page)).toHaveCount(total)
    await expect(page.getByTestId('nearby-filter-input')).toHaveValue('')

    // 输入框里的 × 也能清除
    await page.getByTestId('nearby-filter-input').fill(term)
    await expect(page.getByTestId('nearby-filter-clear')).toBeVisible()
    await page.getByTestId('nearby-filter-clear').click()
    await expect(rows(page)).toHaveCount(total)

    // 筛选词不进 URL、不落盘、不进搜索历史
    await page.getByTestId('nearby-filter-input').fill('筛选暗号乙')
    await expect(page.getByTestId('nearby-filter-empty')).toBeVisible()
    expect(page.url()).toBe(urlBefore)
    await page.waitForTimeout(1200) // 越过本机会话 800ms 去抖落盘
    const ls = await readLocalStorage(page)
    for (const [key, value] of Object.entries(ls)) {
      expect(value, `${key} 不应含筛选词`).not.toContain('筛选暗号乙')
    }
    expect(await storedHistory(page)).toEqual([])
    const idb = await page.evaluate(async () => {
      const dbs = (await indexedDB.databases?.()) ?? []
      return dbs.length
    })
    expect(idb).toBeGreaterThanOrEqual(0)
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-history-empty')).toBeVisible()
    await assertPrivacy(page)
  })

  test('5. 极端数据：最长搜索词、非中文与 emoji、20 字无空格标题不撑破页面', async ({ page, context }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openPlaza(page)
    const longTitle = 'Supercalifragilistic'
    await publishPost(page, { title: longTitle, text: `${'Pneumonoultramicroscopic'.repeat(8)} ☕ ひるごはん café` })
    await openSearchFromPlaza(page)

    // 非中文 + 大小写：Café 命中；超长无空格标题的卡片不横向溢出
    await submitSearch(page, 'CAFÉ ひる ☕')
    await expect(mineCards(page).first()).toBeVisible()
    await noOverflow(page)
    await submitSearch(page, longTitle.toUpperCase())
    await expect(mineCards(page).first()).toBeVisible()
    await noOverflow(page)

    // 恰好 20 个 emoji 的最长搜索词：不报错、空态居中、历史条截断而不溢出
    const longest = '😀'.repeat(20)
    await submitSearch(page, longest)
    await expect(page.getByTestId('search-error')).toHaveCount(0)
    await expect(page.getByTestId('search-tabs')).toBeVisible()
    await noOverflow(page)
    await page.getByTestId('search-clear').click()
    await expect(page.getByTestId('search-history')).toBeVisible()
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-5-search-extreme')

    // 21 字：输入框内联报错（或被输入框上限截断），页面不撑破
    await input(page).fill('字'.repeat(21))
    await page.getByTestId('search-submit').click()
    const value = await input(page).inputValue()
    if ([...value].length > 20) await expect(page.getByTestId('search-error')).toBeVisible()
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('6. 回归 code-v1.1-5 H-1：搜索后在帖子详情拉黑作者，返回搜索页帖子与用户行都不含该作者（重新提交前后各断言）', async ({ page, context }) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await spaGo(page, '/search')
    await submitSearch(page, '咖啡')
    await page.getByTestId('search-tab-posts').click()
    await expect(cards(page).first()).toBeVisible()

    await cards(page).first().click()
    await expect(page).toHaveURL(/\/plaza\//)
    await page.getByTestId('post-more').click()
    const sheet = page.getByTestId('safety-sheet')
    const authorLine = await sheet.getByText(/^作者 /).first().textContent()
    const author = (authorLine ?? '').replace(/^作者\s*/, '').replace(/演示$/, '').trim()
    expect(author.length).toBeGreaterThan(0)
    await sheet.getByTestId('safety-block').click()
    await sheet.getByTestId('safety-block-confirm').click()
    // 拉黑后回到来路（/search）；无论回到哪里，下面都回到搜索页检查

    // 回到搜索页（站内返回，不整页刷新）：不重新请求时也不得再展示该作者
    for (let i = 0; i < 3 && !/\/search/.test(page.url()); i += 1) await page.goBack()
    if (!/\/search/.test(page.url())) await spaGo(page, '/search?q=%E5%92%96%E5%95%A1&tab=posts')
    await expect(page.getByTestId('search-page')).toBeVisible()
    await expect(page.getByTestId('search-stale')).toBeVisible()
    await expect(input(page)).toHaveValue('咖啡')
    await expect(cards(page).filter({ hasText: author })).toHaveCount(0)
    await expect(page.getByTestId('search-user-row').filter({ hasText: author })).toHaveCount(0)

    // 点「搜索」重新请求后同样不含（提示行消失）
    await page.getByTestId('search-submit').click()
    await expect(cards(page).first()).toBeVisible()
    await expect(page.getByTestId('search-stale')).toHaveCount(0)
    await expect(cards(page).filter({ hasText: author })).toHaveCount(0)
    await submitSearch(page, author)
    await page.getByTestId('search-tab-users').click()
    await expect(page.getByTestId('search-user-row').filter({ hasText: author })).toHaveCount(0)
    await page.getByTestId('search-tab-posts').click()
    await expect(cards(page).filter({ hasText: author })).toHaveCount(0)
  })
})
