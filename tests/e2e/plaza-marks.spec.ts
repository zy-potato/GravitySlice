/**
 * M3.5-3a 同感、收藏、分享、举报、拉黑、发帖安全 E2E（local 模式，DATA §25.3）。
 * mobile（webkit 375）与 desktop（chromium 1280）各跑一遍；零 console error 由 helpers 的自动 fixture 断言。
 * 拒绝定位进入：原点 = 默认地标人民广场，广场默认城市 = 上海（16 条演示帖）。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, locationButton, pickPlace, shot, test, toasts } from './helpers'
import { cards, composer, mineCards, narrow, noOverflow, openComposer, openPlaza, publish } from './plaza-helpers'

test.beforeEach(async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

const navLink = (page: Page, name: string) => page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name, exact: true })
const cardById = (page: Page, id: string): Locator => page.locator(`[data-testid="post-card"][data-post-id="${id}"]`)
/** 卡片外多了一层 div，同感按钮是卡片链接的兄弟节点 */
const cardLike = (page: Page, id: string): Locator => cardById(page, id).locator('xpath=..').getByTestId('post-card-like')
const idOf = async (card: Locator): Promise<string> => (await card.getAttribute('data-post-id')) ?? ''
const sheet = (page: Page) => page.getByTestId('safety-sheet')

/** 卡片或详情按钮上的数量：0 时不出现数字 */
async function countOn(button: Locator): Promise<number> {
  const label = (await button.getAttribute('aria-label')) ?? ''
  const m = label.match(/(\d+)\s*人/)
  return m ? Number(m[1]) : 0
}

/** 打开第 n 张演示帖的详情，返回帖子 id */
async function openCard(page: Page, n = 0): Promise<string> {
  const card = cards(page).nth(n)
  const id = await idOf(card)
  await card.click()
  await expect(page).toHaveURL(new RegExp(`/plaza/${id}$`))
  await expect(page.getByTestId('post-detail')).toBeVisible()
  return id
}

async function backToPlaza(page: Page): Promise<void> {
  await page.getByTestId('post-back').click()
  await expect(page).toHaveURL(/\/plaza$/)
  await expect(cards(page).first()).toBeVisible()
}

test('1. 卡片同感：点了不进详情，数量加 1、aria-pressed；再点取消', async ({ page }, testInfo) => {
  const id = await idOf(cards(page).first())
  const like = cardLike(page, id)
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  const before = await countOn(like)
  await like.click()
  await expect(page).toHaveURL(/\/plaza$/)
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(like)).toBe(before + 1)
  await expect(like.getByTestId('post-likes')).toHaveText(String(before + 1))
  await shot(page, testInfo, 'marks-card-liked')
  await like.click()
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => countOn(like)).toBe(before)
  await expect(page).toHaveURL(/\/plaza$/)
  // 卡片的 aria-label 不再带「n 人有同感」
  await expect(cardById(page, id)).not.toHaveAttribute('aria-label', /人有同感/)
  await noOverflow(page)
})

test('2. 详情同感与收藏：点亮、数量加 1；再点取消；数量在 post-like 上，post-meta 不再有「人有同感」', async ({ page }, testInfo) => {
  const id = await openCard(page, 1)
  const like = page.getByTestId('post-like')
  const fav = page.getByTestId('post-favorite')
  await expect(page.getByTestId('post-actions')).toBeVisible()
  await expect(page.getByTestId('post-meta')).not.toContainText('人有同感')
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  await expect(fav).toHaveAttribute('aria-pressed', 'false')
  const before = await countOn(like)
  await like.click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(like)).toBe(before + 1)
  await fav.click()
  await expect(fav).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(like)).toBe(before + 1) // 收藏不影响同感数
  await shot(page, testInfo, 'marks-detail-liked-favorited')
  // 回广场，卡片也是已同感
  await backToPlaza(page)
  await expect(cardLike(page, id)).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(cardLike(page, id))).toBe(before + 1)
  // 再进去取消
  await cardById(page, id).click()
  await like.click()
  await fav.click()
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  await expect(fav).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => countOn(like)).toBe(before)
  // 手机：详情没有底部标签栏与「发起」浮钮
  if (narrow(page)) {
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '发起', exact: true })).toHaveCount(0)
  }
})

test('3. 刷新后同感与收藏仍在（详情页与广场卡片）', async ({ page }) => {
  const id = await openCard(page, 0)
  const like = page.getByTestId('post-like')
  const before = await countOn(like)
  await like.click()
  await page.getByTestId('post-favorite').click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await expect(page.getByTestId('post-like')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('post-favorite')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(page.getByTestId('post-like'))).toBe(before + 1)
  await page.goto('/plaza')
  await expect(cards(page).first()).toBeVisible()
  await expect(cardLike(page, id)).toHaveAttribute('aria-pressed', 'true')
})

test('4. 「我的」：我的同感、我的收藏入口篇数正确 → 列表里有那篇 → 点进详情；取消后回列表不再出现；空状态；直接打开地址可用', async ({ page }, testInfo) => {
  const likedId = await idOf(cards(page).nth(0))
  const favId = await idOf(cards(page).nth(1))
  await cardLike(page, likedId).click()
  await expect(cardLike(page, likedId)).toHaveAttribute('aria-pressed', 'true')
  await cardById(page, favId).click()
  await page.getByTestId('post-favorite').click()
  await expect(page.getByTestId('post-favorite')).toHaveAttribute('aria-pressed', 'true')
  await backToPlaza(page)

  await navLink(page, '我的').click()
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.getByRole('heading', { name: '广场', exact: true })).toBeVisible()
  const liked = page.getByTestId('me-liked-entry')
  const faved = page.getByTestId('me-favorites-entry')
  await expect(liked).toContainText('1')
  await expect(faved).toContainText('1')
  await shot(page, testInfo, 'marks-me-entries')

  await liked.click()
  await expect(page).toHaveURL(/\/me\/liked$/)
  await expect(page.getByTestId('marked-liked')).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
  await expect(cardById(page, likedId)).toBeVisible()
  await shot(page, testInfo, 'marks-liked-page')
  // /me/* 下「我的」导航是当前项
  await expect(navLink(page, '我的')).toHaveAttribute('aria-current', 'page')
  await cardById(page, likedId).click()
  await expect(page).toHaveURL(new RegExp(`/plaza/${likedId}$`))
  // 在详情里取消同感，回到列表那条不再出现
  await page.getByTestId('post-like').click()
  await expect(page.getByTestId('post-like')).toHaveAttribute('aria-pressed', 'false')
  await page.goBack()
  await expect(page).toHaveURL(/\/me\/liked$/)
  await expect(page.getByTestId('marked-empty')).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await page.getByTestId('marked-back').click()
  await expect(page).toHaveURL(/\/me$/)

  // 收藏页，直接打开地址
  await page.goto('/me/favorites')
  await expect(page.getByTestId('marked-favorited')).toBeVisible()
  await expect(cardById(page, favId)).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
  await page.goto('/me/liked')
  await expect(page.getByTestId('marked-empty')).toBeVisible()
  await expect(page.getByTestId('marked-error')).toHaveCount(0)
  await noOverflow(page)
  await page.getByTestId('marked-back').click()
  await expect(page).toHaveURL(/\/me$/)
})

test('4b. 新访客直接打开 /me/favorites 与 /me/liked：空状态，各有去广场的入口', async ({ page }) => {
  for (const [path, id] of [['/me/favorites', 'marked-favorited'], ['/me/liked', 'marked-liked']] as const) {
    await page.goto(path)
    await expect(page.getByTestId(id)).toBeVisible()
    const empty = page.getByTestId('marked-empty')
    await expect(empty).toBeVisible()
    await empty.getByRole('button', { name: '去广场看看' }).click()
    await expect(page).toHaveURL(/\/plaza$/)
    await expect(cards(page).first()).toBeVisible()
  }
})

test('5. 分享：轻提示「链接已复制」，剪贴板是 <origin>/plaza/<id>；自己的帖子多一句「只存在这台设备上」', async ({ page, context, browserName, baseURL }, testInfo) => {
  // webkit 不支持 clipboard-read 权限：只断言提示，不读剪贴板
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const id = await openCard(page, 0)
  await page.getByTestId('post-share').click()
  await expect(toasts(page).filter({ hasText: '链接已复制' })).toBeVisible()
  await expect(toasts(page).filter({ hasText: '只存在这台设备上' })).toHaveCount(0)
  // 手机详情页的轻提示在顶部，不压住底部操作条
  if (narrow(page)) {
    const box = (await toasts(page).filter({ hasText: '链接已复制' }).boundingBox())!
    expect(box.y, '手机详情页轻提示应在顶部').toBeLessThan(150)
  }
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/plaza/${id}`)
  } else {
    testInfo.annotations.push({ type: 'note', description: 'webkit 读不了剪贴板，只断言提示' })
  }
  await expect(page.getByTestId('post-share-manual')).toHaveCount(0)

  // 自己的帖子
  await backToPlaza(page)
  await publish(page, { text: '分享自己的帖子' })
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await expect(page.getByTestId('post-more')).toHaveCount(1) // V1.1-6：作者的「更多」只有编辑
  await page.getByTestId('post-share').click()
  const toast = toasts(page).filter({ hasText: '链接已复制' }).last()
  await expect(toast).toContainText('这条帖子只存在这台设备上，别人暂时打不开')
  await shot(page, testInfo, 'marks-share-own')
})

test('6. 举报帖子：更多 → 举报 → 选理由 → 「已收到举报」，回广场那篇不在，刷新后仍不在，「我的收藏」里也不在', async ({ page }, testInfo) => {
  const id = await openCard(page, 2)
  await page.getByTestId('post-favorite').click()
  await expect(page.getByTestId('post-favorite')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('post-more').click()
  await expect(sheet(page)).toHaveAttribute('data-view', 'menu')
  await sheet(page).getByTestId('safety-report').click()
  await expect(sheet(page)).toHaveAttribute('data-view', 'report')
  await expect(sheet(page).getByTestId('safety-reason')).toHaveText(['不当内容', '骚扰或不友善', '广告或引流', '其他'])
  await shot(page, testInfo, 'marks-report-sheet')
  await sheet(page).getByTestId('safety-reason').first().click()
  await expect(toasts(page).filter({ hasText: '已收到举报' })).toBeVisible()
  await expect(page).toHaveURL(/\/plaza$/)
  await expect(cards(page).first()).toBeVisible()
  await expect(cardById(page, id)).toHaveCount(0)
  await page.reload()
  await expect(cards(page).first()).toBeVisible()
  await expect(cardById(page, id)).toHaveCount(0)
  await page.goto('/me/favorites')
  await expect(page.getByTestId('marked-empty')).toBeVisible()
  await expect(cardById(page, id)).toHaveCount(0)
  // 直接打开详情地址也是「帖子不在了」
  await page.goto(`/plaza/${id}`)
  await expect(page.getByTestId('post-missing')).toBeVisible()
})

test('7. 拉黑作者：确认页含「你们互相看不到对方的信号、帖子和接头房间」；确定后回广场，该作者的帖子都不在；换城市再换回（演示帖重建）仍不在', async ({ page }, testInfo) => {
  await openCard(page, 0)
  await page.getByTestId('post-more').click()
  const authorLine = await sheet(page).getByText(/^作者 /).first().textContent()
  const author = (authorLine ?? '').replace(/^作者\s*/, '').replace(/演示$/, '').trim()
  expect(author.length).toBeGreaterThan(0)
  await sheet(page).getByTestId('safety-block').click()
  await expect(sheet(page)).toHaveAttribute('data-view', 'block')
  const effects = sheet(page).getByTestId('safety-block-effects')
  await expect(effects.locator('li').first()).toContainText('你们互相看不到对方的信号、帖子和接头房间')
  await expect(effects).toContainText('后续可在「我的 → 隐私与安全」中解除；已清空的关注、搭子和私信不会恢复')
  await shot(page, testInfo, 'marks-block-sheet')
  await sheet(page).getByTestId('safety-block-confirm').click()
  await expect(toasts(page).filter({ hasText: /^已拉黑/ })).toBeVisible()
  await expect(page).toHaveURL(/\/plaza$/)
  await expect(cards(page).first()).toBeVisible()
  const byAuthor = () => cards(page).filter({ hasText: author })
  await expect(byAuthor()).toHaveCount(0)
  const remaining = await cards(page).count()
  expect(remaining).toBeGreaterThan(0)

  // 换城市（原点）再换回：演示帖会清掉重建，拉黑仍然有效
  await navLink(page, '附近').click()
  await locationButton(page).click()
  await pickPlace(page, '广州', '天河体育中心')
  await expect(locationButton(page)).toContainText('天河体育中心')
  await locationButton(page).click()
  await pickPlace(page, '上海', '人民广场')
  await expect(locationButton(page)).toContainText('人民广场')
  await openPlaza(page)
  await expect(byAuthor()).toHaveCount(0)
  await expect(cards(page)).toHaveCount(remaining)
})

test('8. 自己的帖子的「更多」只有编辑、没有举报；删除仍在', async ({ page }) => {
  await publish(page, { text: '我的帖子，没有举报入口' })
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-detail')).toBeVisible()
  // V1.1-6：24 小时内可编辑 → 作者的「更多」是自己的菜单（只有编辑），不是举报 / 拉黑
  await page.getByTestId('post-more').click()
  await expect(page.getByTestId('post-own-more-sheet')).toBeVisible()
  await expect(page.getByTestId('post-more-edit')).toBeVisible()
  await expect(page.getByRole('button', { name: /举报|拉黑/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('post-own-more-sheet')).toHaveCount(0)
  await expect(page.getByTestId('post-delete')).toBeVisible()
  // 同感、收藏、分享照常可用
  await page.getByTestId('post-like').click()
  await expect(page.getByTestId('post-like')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(page.getByTestId('post-like'))).toBe(1)
})

test('9. 发帖敏感词：标题落在 composer-title-error，正文落在 composer-text-error，不在 composer-error', async ({ page }, testInfo) => {
  const c = await openComposer(page)
  await c.getByTestId('composer-title').fill('周末赌博局')
  await c.getByTestId('composer-text').fill('正常内容')
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-title-error')).toHaveText(/标题包含敏感词「赌博」，请修改后重试/)
  await expect(c.getByTestId('composer-text-error')).toHaveCount(0)
  await expect(c.getByTestId('composer-error')).toHaveCount(0)
  await expect(composer(page)).toBeVisible()
  await shot(page, testInfo, 'marks-title-error')
  // 改掉标题 → 错误消失；正文再命中
  await c.getByTestId('composer-title').fill('周末散步')
  await expect(c.getByTestId('composer-title-error')).toHaveCount(0)
  await c.getByTestId('composer-text').fill('一起去赌场')
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-text-error')).toHaveText(/正文包含敏感词「赌场」，请修改后重试/)
  await expect(c.getByTestId('composer-title-error')).toHaveCount(0)
  await expect(c.getByTestId('composer-error')).toHaveCount(0)
  await shot(page, testInfo, 'marks-text-error')
  // 零宽字符拆开的敏感词同样被拦
  await c.getByTestId('composer-text').fill('一起去赌\u{200B}场')
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-text-error')).toHaveText(/敏感词/)
  // 改好后能发
  await c.getByTestId('composer-text').fill('一起去公园')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(mineCards(page)).toHaveCount(1)
})

test('10. 发帖频控：连发 10 篇后第 11 篇轻提示「一小时内最多发 10 篇，晚点再发」，草稿保留，不出现在 composer-error', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  for (let i = 1; i <= 10; i += 1) await publish(page, { text: `连发第 ${i} 篇` })
  await expect(mineCards(page)).toHaveCount(10)
  const c = await openComposer(page)
  await c.getByTestId('composer-text').fill('第十一篇，不该发出去')
  await c.getByTestId('composer-publish').click()
  await expect(toasts(page).filter({ hasText: '一小时内最多发 10 篇，晚点再发' })).toBeVisible()
  await expect(composer(page)).toBeVisible()
  await expect(c.getByTestId('composer-text')).toHaveValue('第十一篇，不该发出去')
  await expect(c.getByTestId('composer-error')).toHaveCount(0)
  await expect(c.getByTestId('composer-text-error')).toHaveCount(0)
  await shot(page, testInfo, 'marks-rate-limited')
})

test('11. 减弱动效：点同感、收藏状态正确，页面无错误', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const id = await idOf(cards(page).first())
  const like = cardLike(page, id)
  const before = await countOn(like)
  await like.click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(like)).toBe(before + 1)
  await cardById(page, id).click()
  await expect(page.getByTestId('post-like')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('post-like').click()
  await page.getByTestId('post-favorite').click()
  await expect(page.getByTestId('post-like')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('post-favorite')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countOn(page.getByTestId('post-like'))).toBe(before)
})

test('12. 剪贴板不可用：给出可手动复制的地址（自己的帖子多本机提醒），点「好了」关闭后焦点回到分享按钮', async ({ page }, testInfo) => {
  await page.evaluate(() => {
    Object.defineProperty(Clipboard.prototype, 'writeText', { configurable: true, value: () => Promise.reject(new Error('denied')) })
  })
  const id = await openCard(page, 0)
  await page.getByTestId('post-share').click()
  const manual = page.getByTestId('post-share-manual')
  await expect(manual).toBeVisible()
  await expect(manual.locator('input')).toHaveValue(new RegExp(`/plaza/${id}$`))
  await expect(page.getByTestId('post-share-local-note')).toHaveCount(0)
  await expect(toasts(page).filter({ hasText: '链接已复制' })).toHaveCount(0)
  await manual.getByRole('button', { name: '好了' }).click()
  await expect(manual).toHaveCount(0)
  await expect(page.getByTestId('post-share')).toBeFocused()

  // 自己的帖子：手动复制框里有本机提醒
  await backToPlaza(page)
  await publish(page, { text: '手动复制自己的帖子' })
  await mineCards(page).first().click()
  await page.getByTestId('post-share').click()
  await expect(page.getByTestId('post-share-local-note')).toContainText('只存在这台设备上')
  await shot(page, testInfo, 'marks-share-manual-own')
  await page.getByTestId('post-share-manual').getByRole('button', { name: '好了' }).click()
  await expect(page.getByTestId('post-share')).toBeFocused()
})

test('13. 卡片同感按钮在 0 同感时命中区为 44×44；有数量时高 44', async ({ page }) => {
  await publish(page, { text: '零同感的帖子' })
  const mine = await idOf(mineCards(page).first())
  const like = cardLike(page, mine)
  await expect(like.getByTestId('post-likes')).toHaveCount(0)
  const box = (await like.boundingBox())!
  expect(Math.round(box.width)).toBe(44)
  expect(Math.round(box.height)).toBe(44)
  await like.click()
  await expect(like.getByTestId('post-likes')).toHaveText('1')
  expect(Math.round((await like.boundingBox())!.height)).toBe(44)
})
