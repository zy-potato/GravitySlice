/**
 * V1.1-7 长列表与懒加载 E2E（DATA §40.2–40.3，local 模式）：
 * 1. 广场 >60 帖：DOM 条目远少于总数、滚动后新条目挂载、进详情再返回滚动位置恢复（≤8px）、哨兵不发请求
 * 2. 通知 >40 条：DOM 受限、点行进楼层再返回位置恢复与焦点回行、楼层直达目标评论高亮
 * 3. 评论 >40 组：DOM 受限、滚动后挂载后面的楼层
 * 4. 懒加载路由直接打开 / 刷新；分块请求被拦截 → chunk-error，换页后清除
 * 造数：dev server 下 import 页面同一个 data 模块单例的 store（与 plaza-extreme 同法），只在本机浏览器内存里。
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Page } from '@playwright/test'

import { enter, expect, test } from './helpers'
import { allCities, noOverflow, openPlaza, publish, cards } from './plaza-helpers'

const POSTS = 66
const COMMENTERS = 70
const MY_POST = 'perf-my-post'

interface Seeded {
  commentIds: string[]
}

/** 注入：66 篇他人帖、1 篇我的帖、70 位访客各评论我的帖一次（产生 70 条评论通知） */
async function seedHeavy(page: Page): Promise<Seeded> {
  return page.evaluate(
    async ({ posts, commenters, myPost }) => {
      const url =
        performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/data\/index\.ts/.test(n)) ??
        '/src/data/index.ts'
      const mod = (await import(/* @vite-ignore */ url)) as {
        store: {
          seed: (input: unknown) => unknown
          createComment: (visitorId: string, input: { postId: string; text: string }) => { id: string }
        }
      }
      const me = localStorage.getItem('gs.visitorId') ?? ''
      const visitors = Array.from({ length: commenters }, (_, i) => ({ id: `perf-v-${i}`, name: i % 7 === 0 ? 'J' : `性能访客${i}` }))
      const base = Date.now() - 3 * 60 * 60_000
      const feed = Array.from({ length: posts }, (_, i) => ({
        id: `perf-post-${i}`,
        visitorId: `perf-v-${i % commenters}`,
        text: `性能帖 ${i} ${'江边散步聊聊 '.repeat(1 + (i % 4))}`,
        slice: 'coffee',
        cityId: null,
        createdAt: new Date(base + i * 60_000).toISOString(),
      }))
      mod.store.seed({
        visitors,
        posts: [...feed, { id: myPost, visitorId: me, text: '我的长楼层帖', slice: 'coffee', cityId: null }],
      })
      const commentIds: string[] = []
      for (const v of visitors) {
        commentIds.push(mod.store.createComment(v.id, { postId: myPost, text: `楼层评论来自 ${v.id}` }).id)
      }
      return { commentIds }
    },
    { posts: POSTS, commenters: COMMENTERS, myPost: MY_POST },
  )
}

/** 站内跳转（不刷新，保住本机内存里的造数） */
async function spaGo(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => {
    history.pushState({}, '', p)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY))
const windowScrollTo = (page: Page, y: number) => page.evaluate((v) => window.scrollTo(0, v), y)
const settle = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))

/** 贴到「距顶 y」，等布局稳定后读回实际 scrollY */
async function scrollAndRead(page: Page, y: number): Promise<number> {
  await windowScrollTo(page, y)
  await settle(page)
  await page.waitForTimeout(250)
  return scrollY(page)
}

async function loadAllNotifications(page: Page): Promise<void> {
  const more = page.getByTestId('notifications-more')
  for (let i = 0; i < 6 && (await more.count()) > 0; i++) {
    await more.click()
    await page.waitForTimeout(200)
  }
  await expect(more).toHaveCount(0)
}

test.describe('V1.1-7 长列表', () => {
  test('1. 广场 66 帖：DOM 受限、滚动挂载新条目、详情返回位置恢复、哨兵不发请求', async ({ page }) => {
    test.setTimeout(90_000)
    await enter(page)
    await seedHeavy(page)
    const requests: string[] = []
    page.on('request', (r) => requests.push(r.url()))
    await openPlaza(page)
    await allCities(page)
    const feed = page.getByTestId('post-feed')
    await expect(feed).toHaveAttribute('data-virtual', 'true')
    const initial = await cards(page).count()
    expect(initial).toBeGreaterThan(0)
    expect(initial).toBeLessThan(POSTS / 2)
    // 帖子总数超过虚拟化门槛（>40）
    expect(POSTS).toBeGreaterThan(40)
    const firstIdsBefore = await cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id') ?? e.id))

    // 哨兵：local 下 nextCursor 恒 null，不发任何数据请求
    const sentinel = page.getByTestId('plaza-feed-sentinel')
    if ((await sentinel.count()) > 0) await expect(sentinel).not.toHaveAttribute('data-has-more', /.*/)
    await expect(page.getByTestId('plaza-feed-loading-more')).toHaveCount(0)
    expect(requests.filter((u) => /\/api\/|functions\/v1/.test(u))).toEqual([])

    // 滚到中部：旧条目卸载、新条目挂载，DOM 数仍受限
    const target = await scrollAndRead(page, 2500)
    expect(target).toBeGreaterThan(1500)
    const midIds = await cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id') ?? e.id))
    expect(midIds.length).toBeLessThan(40)
    expect(midIds.filter((id) => !firstIdsBefore.includes(id)).length).toBeGreaterThan(0)

    // 点中间某张卡进详情，再返回：滚动位置恢复（容差 8px）
    const card = cards(page).nth(Math.floor(midIds.length / 2))
    await card.scrollIntoViewIfNeeded()
    await settle(page)
    const before = await scrollY(page)
    await card.click()
    await expect(page).toHaveURL(/\/plaza\/.+/)
    await page.goBack()
    await expect(page.getByTestId('post-feed')).toBeVisible()
    await expect.poll(async () => Math.abs((await scrollY(page)) - before), { timeout: 5_000 }).toBeLessThanOrEqual(8)
    await noOverflow(page)
  })

  test('2. 通知 70 条：DOM 受限、点行进楼层再返回位置恢复与焦点回行、楼层直达高亮', async ({ page }) => {
    test.setTimeout(90_000)
    await enter(page)
    const { commentIds } = await seedHeavy(page)
    await spaGo(page, '/messages?tab=notifications')
    await expect(page.getByTestId('notification-row').first()).toBeVisible()
    await loadAllNotifications(page)
    const list = page.getByTestId('notification-list')
    await expect(list).toHaveAttribute('data-virtual', 'true')
    const rows = page.getByTestId('notification-row')
    const mounted = await rows.count()
    expect(mounted).toBeLessThan(COMMENTERS / 2)

    // 滚动后挂载新行
    await windowScrollTo(page, 0)
    const idsTop = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-notification-id')))
    await scrollAndRead(page, 1800)
    const idsMid = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-notification-id')))
    expect(idsMid.filter((id) => !idsTop.includes(id)).length).toBeGreaterThan(0)

    // 点中部一行的链接进楼层，再返回：位置恢复，焦点回该行
    const row = rows.nth(Math.floor(idsMid.length / 2))
    const rowId = await row.getAttribute('data-notification-id')
    await row.scrollIntoViewIfNeeded()
    await settle(page)
    const before = await scrollY(page)
    await row.getByTestId('notification-link').click()
    await expect(page).toHaveURL(/\/plaza\/[^/?]+\?comment=.+/)
    // 楼层直达：目标评论带 data-target
    await expect(page.locator('[data-target]').first()).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('notification-list')).toBeVisible()
    await expect.poll(async () => Math.abs((await scrollY(page)) - before), { timeout: 5_000 }).toBeLessThanOrEqual(8)
    const inRow = await page.evaluate(
      (id) => !!document.activeElement?.closest(`[data-testid="notification-row"][data-notification-id="${id}"]`),
      rowId,
    )
    expect(inRow, '焦点应回到刚点开的通知行').toBe(true)
    expect(commentIds.length).toBe(COMMENTERS)
    await noOverflow(page)
  })

  test('3. 评论 70 组：DOM 受限、滚动后挂载后面的楼层；?comment= 直达目标高亮', async ({ page }) => {
    test.setTimeout(90_000)
    await enter(page)
    const { commentIds } = await seedHeavy(page)
    // 目标取最老的一批（列表按时间倒序时落在很后面），验证直达仍被置顶挂载并高亮
    const targetId = commentIds[3]!
    await spaGo(page, `/plaza/${MY_POST}?comment=${targetId}`)
    const threads = page.getByTestId('comment-thread')
    await expect(threads.first()).toBeVisible({ timeout: 10_000 })
    // 直达：目标评论所在楼层置顶挂载并高亮（用户随后滚走则按虚拟化卸载，属预期）
    const target = page.locator(`[data-testid="comment-thread"][data-comment-id="${targetId}"]`)
    await expect(target).toHaveAttribute('data-pinned', 'true')
    await expect(page.locator('[data-target]').first()).toBeVisible()
    // 每页 20 组，点「加载更多」直到没有
    const more = page.getByTestId('comments-more')
    for (let i = 0; i < 6 && (await more.count()) > 0; i++) {
      await more.scrollIntoViewIfNeeded()
      await more.click()
      await page.waitForTimeout(250)
    }
    await expect(more).toHaveCount(0)
    await expect(page.getByTestId('comment-list')).toHaveAttribute('data-virtual', 'true')
    expect(await threads.count()).toBeLessThan(COMMENTERS / 2)

    const ids = () => threads.evaluateAll((els) => els.map((e) => e.getAttribute('data-comment-id')))
    const first = await ids()
    // 手机跟窗口、电脑在右栏滚动容器里滚
    await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('[data-testid="comments-scroll"]')
      if (rail && rail.scrollHeight > rail.clientHeight) rail.scrollTop = rail.scrollHeight
      else window.scrollTo(0, document.documentElement.scrollHeight)
    })
    await settle(page)
    await page.waitForTimeout(300)
    const last = await ids()
    expect(last.filter((id) => !first.includes(id)).length).toBeGreaterThan(0)
    expect(last.length).toBeLessThan(COMMENTERS / 2)
    await noOverflow(page)
  })
})

test.describe('V1.1-7 懒加载路由', () => {
  test('4. /me/settings、/search、/plaza/:id 直接打开与刷新都正常', async ({ page }) => {
    test.setTimeout(90_000)
    await enter(page)
    await openPlaza(page)
    await publish(page, { text: '懒加载路由直达测试帖' })
    await cards(page).first().click()
    await expect(page).toHaveURL(/\/plaza\/.+/)
    const postPath = new URL(page.url()).pathname
    // 等详情分块与内容都到位再整页跳走，避免离开时中断在途分块请求（webkit 会记 console 错误，属测试干扰）
    await expect(page.getByText('懒加载路由直达测试帖').first()).toBeVisible({ timeout: 10_000 })
    // 详情页的子模块（评论、轮播、播放器）在 dev 下是逐个 ESM 请求，等评论区出现并稍候，别在它们在途时整页跳走
    await expect(page.getByTestId('comments-title').first()).toBeVisible({ timeout: 10_000 })
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(800)

    const checks: Array<{ path: string; ready: () => Promise<void> }> = [
      { path: '/me/settings', ready: () => expect(page.getByRole('heading', { level: 1, name: '设置' })).toBeVisible({ timeout: 10_000 }) },
      { path: '/search', ready: () => expect(page.getByRole('searchbox').or(page.getByRole('textbox')).first()).toBeVisible({ timeout: 10_000 }) },
      { path: postPath, ready: () => expect(page.getByTestId('post-detail').or(page.getByText('懒加载路由直达测试帖').first()).first()).toBeVisible({ timeout: 10_000 }) },
    ]
    for (const c of checks) {
        await page.goto(c.path)
      await c.ready()
      await page.waitForLoadState('networkidle')
      await expect(page.getByTestId('chunk-error')).toHaveCount(0)
      await expect(page.getByTestId('page-skeleton')).toHaveCount(0)
      await page.reload()
      await c.ready()
      await page.waitForLoadState('networkidle')
      await expect(page.getByTestId('chunk-error')).toHaveCount(0)
    }
  })

  test('5. 拦截页面分块：显示 chunk-error（含刷新重试），换页后清除', async ({ page, consoleErrors }) => {
    test.setTimeout(60_000)
    await enter(page)
    // 还没加载过设置页的分块；dev 下分块是 /src/app/**/SettingsPage 模块请求
    await page.route(/SettingsPage/, (route) => route.abort())
    await spaGo(page, '/me/settings')
    const err = page.getByTestId('chunk-error')
    await expect(err).toBeVisible({ timeout: 10_000 })
    await expect(err.getByRole('button', { name: /刷新重试/ }).or(err.getByText(/刷新重试/)).first()).toBeVisible()
    // 换页（站内导航）后错误卡片清除
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
    await expect(page.getByTestId('chunk-error')).toHaveCount(0)
    // 只允许「被拦截的分块加载失败」这一类 console 错误，其余照旧零容忍
    const expected = /ERR_FAILED|dynamically imported module|Importing a module script failed/
    expect(consoleErrors.length, '应有分块失败的 console 记录').toBeGreaterThan(0)
    expect(consoleErrors.filter((e) => !expected.test(e))).toEqual([])
    consoleErrors.length = 0
  })

  test('6. 通知返回快照不绕过拉黑（code-v1.1-7 H-1）：楼层拉黑评论者 + 主页拉黑关注者', async ({ page }) => {
    test.setTimeout(90_000)
    await enter(page)
    await page.evaluate(async () => {
      const url =
        performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/data\/index\.ts/.test(n)) ??
        '/src/data/index.ts'
      const mod = (await import(/* @vite-ignore */ url)) as {
        store: {
          seed: (input: unknown) => unknown
          createComment: (visitorId: string, input: { postId: string; text: string }) => { id: string }
          followUser: (viewerId: string, targetVisitorId: string) => unknown
        }
      }
      const me = localStorage.getItem('gs.visitorId') ?? ''
      mod.store.seed({
        visitors: [
          { id: 'h1-commenter', name: '待拉黑评友' },
          { id: 'h1-follower', name: '待拉黑粉丝' },
          { id: 'h1-keeper', name: '保留邻友' },
        ],
        posts: [{ id: 'h1-post', visitorId: me, text: 'H1 拉黑返回快照回归测试帖', slice: 'coffee', cityId: null }],
      })
      mod.store.createComment('h1-keeper', { postId: 'h1-post', text: '正常保留的评论' })
      mod.store.createComment('h1-commenter', { postId: 'h1-post', text: '待拉黑的楼层评论' })
      mod.store.followUser('h1-follower', me)
    })

    await spaGo(page, '/messages?tab=notifications')
    const rows = page.getByTestId('notification-row')
    await expect(rows.filter({ hasText: '待拉黑评友' })).toHaveCount(1, { timeout: 10_000 })
    await expect(rows.filter({ hasText: '待拉黑粉丝' })).toHaveCount(1)
    await expect(rows.filter({ hasText: '保留邻友' })).toHaveCount(1)

    // 路径 A：点评论通知进楼层 → 评论「更多」拉黑评论者 → 浏览器返回通知列表，该行必须立即消失
    await rows.filter({ hasText: '待拉黑评友' }).getByTestId('notification-link').click()
    await expect(page).toHaveURL(/\/plaza\/h1-post\?comment=.+/)
    const target = page.locator('[data-target]').first()
    await expect(target).toBeVisible({ timeout: 10_000 })
    await target.getByTestId('comment-more').click()
    const safety = page.getByTestId('safety-sheet')
    await expect(safety).toBeVisible()
    await safety.getByTestId('safety-block').click()
    await safety.getByTestId('safety-block-confirm').click()
    await expect(safety).toHaveCount(0)

    await page.goBack()
    await expect(page.getByTestId('notification-list')).toBeVisible({ timeout: 10_000 })
    await expect(rows.filter({ hasText: '保留邻友' })).toHaveCount(1)
    await expect(rows.filter({ hasText: '待拉黑评友' })).toHaveCount(0)

    // 路径 B：点关注通知进对方主页 → 主页「更多」拉黑关注者 → 浏览器返回通知列表，该行必须立即消失
    await rows.filter({ hasText: '待拉黑粉丝' }).getByTestId('notification-link').click()
    await expect(page).toHaveURL(/\/u\/.+/)
    await page.getByTestId('profile-more').click()
    await expect(safety).toBeVisible()
    await safety.getByTestId('safety-block').click()
    await safety.getByTestId('safety-block-confirm').click()
    await expect(safety).toHaveCount(0)

    await page.goBack()
    await expect(page.getByTestId('notification-list')).toBeVisible({ timeout: 10_000 })
    await expect(rows.filter({ hasText: '保留邻友' })).toHaveCount(1)
    await expect(rows.filter({ hasText: '待拉黑粉丝' })).toHaveCount(0)
    await expect(rows.filter({ hasText: '待拉黑评友' })).toHaveCount(0)
    await noOverflow(page)
  })
})
