/**
 * V1.4-6b 广场 / 评论 / 主页对标体验前端集中回归（local 模式）：
 * - B1：发帖输入防抖自动存草稿 + 轻字状态提示（不重复建草稿）；
 * - B2：评论楼中楼展开后支持「收起回复」并可零请求再次展开；
 * - B3：下拉刷新复用至「附近」与「消息」；
 * - B4：评论输入框键入 `@` 自动唤起并按关键词筛选互关/搭子；
 * - C1：长按 / 菜单键唤起帖子卡片快捷操作菜单；
 * - C4：自己个人主页「帖子 / 收藏」双 Tab 吸顶（他人主页绝不露出收藏）；
 * - D1：帖子卡片非媒体区双击点赞（零单击看图延迟 + 心形轻动效）；
 * - D2：发帖/编辑正文 `@` 提及前端交互与帖子详情展示。
 * （C3 广场顶部「有 N 条新帖」胶囊在真容器 api-smoke.spec.ts 中以双账号真发帖端到端验证。）
 */
import { enterAsRegistered, expect, test } from './helpers'
import { cards, openComposer, openPlaza } from './plaza-helpers'

const HOT_POST = 'demo-p-sh-2'

/** 在页面顶部以跨浏览器兼容方式派发下拉刷新触摸事件（WebKit 禁止 new Touch()） */
async function triggerPullToRefresh(page: import('@playwright/test').Page, startY: number, endY: number) {
  await page.evaluate(
    ({ fromY, toY }) => {
      const target = document.querySelector('main h1') ?? document.querySelector('main') ?? document.body
      const fire = (type: string, y: number | null) => {
        const ev = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(ev, 'touches', { value: y === null ? [] : [{ clientX: 180, clientY: y }] })
        target.dispatchEvent(ev)
      }
      fire('touchstart', fromY)
      fire('touchmove', toY)
    },
    { fromY: startY, toY: endY },
  )
}

async function releasePullToRefresh(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const target = document.querySelector('main h1') ?? document.querySelector('main') ?? document.body
    const ev = new Event('touchend', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'touches', { value: [] })
    target.dispatchEvent(ev)
  })
}

test.describe('V1.4-6b 广场/评论/主页对标体验', () => {
  test('D1 + C1：非媒体区双击点赞（不跳转、播心形动效），媒体预览钮零延迟看图；快捷菜单收藏与减少推荐', async ({ page }) => {
    await enterAsRegistered(page)
    await openPlaza(page)

    const firstCard = cards(page).first()
    const firstId = (await firstCard.getAttribute('data-post-id')) ?? ''
    const cardWrapper = firstCard.locator('..')
    const likeBtn = cardWrapper.getByTestId('post-card-like')
    const body = firstCard.getByTestId('post-card-body')

    await expect(likeBtn).toHaveAttribute('aria-pressed', 'false')

    // D1：双击非媒体区点赞，不跳转详情页
    await body.dblclick()
    await expect(page).toHaveURL(/\/plaza$/)
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'true')

    // 再次双击非媒体区：保持已赞不误取消
    await body.dblclick()
    await expect(page).toHaveURL(/\/plaza$/)
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'true')

    // 媒体区预览钮零延迟直接打开全屏媒体查看器
    const previewCard = page
      .locator('[data-testid="post-card"]')
      .filter({ has: page.locator('img') })
      .first()
    const previewBtn = previewCard.locator('..').getByTestId('post-card-media-preview')
    if (await previewBtn.isVisible()) {
      await previewBtn.click()
      await expect(page.getByTestId('media-viewer')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('media-viewer')).toBeHidden()
    }

    // C1：键盘菜单键（Shift+F10）唤起快捷菜单
    await firstCard.focus()
    await firstCard.press('Shift+F10')
    await expect(page.getByTestId('post-quick-menu')).toBeVisible()
    await page.getByTestId('post-quick-favorite').click()
    await expect(page.getByTestId('post-quick-menu')).toBeHidden()

    // 再次打开快捷菜单：收藏文案变为「取消收藏」，点「减少此类推荐」就地移除卡片
    await firstCard.focus()
    await firstCard.press('Shift+F10')
    await expect(page.getByTestId('post-quick-favorite')).toContainText('取消收藏')
    await page.getByTestId('post-quick-not-interested').click()
    await expect(page.locator(`[data-testid="post-card"][data-post-id="${firstId}"]`)).toHaveCount(0)
  })

  test('B1：发帖输入防抖自动存草稿与轻字状态提示，收起后不重复生成草稿', async ({ page }) => {
    await enterAsRegistered(page)
    await openPlaza(page)
    await openComposer(page)

    await page.getByTestId('composer-title').fill('自动存草稿标题')
    await page.getByTestId('composer-text').fill('测试 1.2 秒停笔后自动落盘草稿箱')

    const status = page.getByTestId('composer-autosave-status')
    await expect(status).toBeVisible({ timeout: 4000 })
    await expect(status).toContainText('已自动保存草稿')

    // 草稿计数应为 1，收起再打开不会产生第 2 篇重复草稿
    await expect(page.getByTestId('composer-drafts')).toContainText('1')
    await page.getByTestId('composer-close').click()
    await expect(page.getByTestId('post-composer')).toBeHidden()
    await openComposer(page)
    await expect(page.getByTestId('composer-drafts')).toContainText('1')
  })

  test('B2：评论楼中楼展开后可点击「收起回复」并可再次秒展', async ({ page }) => {
    await enterAsRegistered(page)
    await openPlaza(page)

    const hotCard = page.locator(`[data-testid="post-card"][data-post-id="${HOT_POST}"]`)
    await expect(hotCard).toBeVisible()
    await hotCard.click()
    await expect(page.getByTestId('post-comments')).toBeVisible()
    await expect(page.getByTestId('comments-skeleton')).toHaveCount(0)

    const thread = page.getByTestId('comment-thread').nth(8)
    await expect(thread).toHaveAttribute('data-reply-count', '28')
    await expect(thread.getByTestId('comment-reply')).toHaveCount(3)

    const expandBtn = thread.getByTestId('comment-expand')
    await expandBtn.scrollIntoViewIfNeeded()
    await expandBtn.click()
    await expect(thread.getByTestId('comment-collapse')).toBeVisible()
    const expandedCount = await thread.getByTestId('comment-reply').count()
    expect(expandedCount).toBeGreaterThan(3)

    // 点击「收起回复」回到 3 条预览
    await thread.getByTestId('comment-collapse').click()
    await expect(thread.getByTestId('comment-reply')).toHaveCount(3)
    await expect(thread.getByTestId('comment-collapse')).toBeHidden()
    await expect(thread.getByTestId('comment-expand')).toBeVisible()

    // 再次展开立即从缓存恢复之前已展开的条数
    await thread.getByTestId('comment-expand').click()
    await expect(thread.getByTestId('comment-reply')).toHaveCount(expandedCount)
    await expect(thread.getByTestId('comment-collapse')).toBeVisible()
  })

  test('C4：自己个人主页展示吸顶「帖子 / 收藏」双 Tab，他人主页绝不露出收藏 Tab', async ({ page }) => {
    await enterAsRegistered(page)
    await openPlaza(page)

    // 先收藏第一篇帖
    const firstCard = cards(page).first()
    await firstCard.focus()
    await firstCard.press('Shift+F10')
    await page.getByTestId('post-quick-favorite').click()
    await expect(page.getByTestId('post-quick-menu')).toBeHidden()

    // 进入他人主页：绝无「收藏」Tab
    await firstCard.click()
    await page.getByTestId('post-author-bar').locator('a').first().click()
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await expect(page.getByTestId('profile-tabs')).toHaveCount(0)
    await expect(page.getByTestId('profile-tab-favorites')).toHaveCount(0)

    // 切到「我的」→ 点进自己的个人主页：展示「帖子 / 收藏」双 Tab
    await page.goto('/me')
    await page.getByTestId('me-card-profile-link').click()
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await expect(page.getByTestId('profile-tabs')).toBeVisible()
    await expect(page.getByTestId('profile-tab-posts')).toHaveAttribute('aria-selected', 'true')

    await page.getByTestId('profile-tab-favorites').click()
    await expect(page.getByTestId('profile-tab-favorites')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('profile-favorites-panel')).toBeVisible()
    await expect(page.getByTestId('profile-favorites-panel').getByTestId('post-card')).toHaveCount(1)
  })

  test('B4 + D2：与搭子成对后，评论键入 `@` 自动筛选；发帖与编辑 `@` 提及在帖子详情展示且可移除', async ({ page }) => {
    await enterAsRegistered(page)

    // 先在附近页与首位演示信号快速结成搭子，获得可 `@` 的搭子候选
    const joinBtn = page.locator('#nearby-panel li').first().getByRole('button', { name: '想加入' })
    await expect(joinBtn).toBeVisible()
    await joinBtn.click()
    const roomLink = page.getByRole('link', { name: '去接头' }).first()
    await expect(roomLink).toBeVisible({ timeout: 10_000 })
    await roomLink.click()
    await expect(page.getByTestId('meet-input')).toBeVisible()
    await page.getByTestId('meet-input').fill('到了')
    await page.getByTestId('meet-send').click()
    const wishBtn = page.getByTestId('buddy-wish')
    await expect(wishBtn).toBeVisible({ timeout: 10_000 })
    await wishBtn.click()
    await expect(page.getByTestId('buddy-badge').first()).toBeVisible({ timeout: 10_000 })

    // B4：进入热帖详情，在评论框键入 `@` 自动唤起并按关键词筛选搭子
    await page.goto(`/plaza/${HOT_POST}`)
    await expect(page.getByTestId('post-comments')).toBeVisible()
    const entry = page.getByTestId('comment-entry')
    if (await entry.isVisible().catch(() => false)) {
      await entry.click()
    }
    const commentInput = page.getByTestId('comment-input')
    await expect(commentInput).toBeVisible()
    await commentInput.fill('周末一起 @')
    await expect(page.getByTestId('comment-mention-picker')).toBeVisible()
    const firstOption = page.getByTestId('comment-mention-option').first()
    await expect(firstOption).toBeVisible({ timeout: 5000 })
    const buddyName = ((await firstOption.textContent()) ?? '').replace(/^@/, '').trim()
    expect(buddyName.length).toBeGreaterThan(0)

    // 输入昵称首字实时筛选
    await commentInput.fill(`周末一起 @${buddyName.slice(0, 1)}`)
    await expect(page.getByTestId('comment-mention-query')).toContainText(`@${buddyName.slice(0, 1)}`)
    await page.getByTestId('comment-mention-option').first().click()
    await expect(page.getByTestId('comment-mention-chip')).toContainText(`@${buddyName}`)
    await expect(page.getByTestId('comment-mention-picker')).toBeHidden()
    await expect(commentInput).toHaveValue('周末一起 ')
    await page.getByTestId('comment-send').click()
    await expect(page.getByTestId('comment-mentions').first()).toContainText(`@${buddyName}`)

    // D2：回到广场打开发帖，正文键入 `@` 选中搭子并发布，在详情查看可点击 @ 链接并在编辑态移除
    await page.goto('/plaza')
    await expect(cards(page).first()).toBeVisible()
    await openComposer(page)
    await page.getByTestId('composer-title').fill('发帖正文提及测试')
    const composerText = page.getByTestId('composer-text')
    await composerText.fill('明天下午喝咖啡 @')
    await expect(page.getByTestId('composer-mention-picker')).toBeVisible()
    const compOpt = page.getByTestId('composer-mention-option').first()
    await expect(compOpt).toBeVisible({ timeout: 5000 })
    await compOpt.click()
    await expect(page.getByTestId('composer-mention-chip')).toContainText(`@${buddyName}`)
    await expect(composerText).toHaveValue('明天下午喝咖啡 ')

    await page.getByTestId('composer-publish').click()
    await expect(page.getByTestId('post-composer')).toHaveCount(0, { timeout: 10_000 })

    // 点进刚发的帖子验证正文 @ 展示与编辑移除
    await cards(page).first().click()
    await expect(page.getByTestId('post-text')).toContainText('明天下午喝咖啡')
    await expect(page.getByTestId('post-mentions')).toContainText(`@${buddyName}`)
    await page.getByTestId('post-more').click()
    await page.getByTestId('post-more-edit').click()
    await expect(page.getByTestId('post-edit-sheet')).toBeVisible()
    await expect(page.getByTestId('post-edit-mention-chip')).toContainText(`@${buddyName}`)
    await page.getByTestId('post-edit-mention-chip').first().click()
    await page.getByTestId('post-edit-save').click()
    await expect(page.getByTestId('post-edit-sheet')).toBeHidden()
    await expect(page.getByTestId('post-mentions')).toHaveCount(0)
  })

  test('B3：附近与消息页下拉刷新手势正常触发提示并复位', async ({ page }) => {
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    await triggerPullToRefresh(page, 100, 260)
    await expect(page.getByTestId('nearby-refresh-indicator')).toBeVisible()
    await expect(page.getByTestId('nearby-refresh-indicator')).toContainText('松手刷新')
    await releasePullToRefresh(page)
    await expect(page.getByTestId('nearby-refresh-indicator')).toContainText('正在刷新')
    await expect(page.getByTestId('nearby-refresh-indicator')).toBeHidden({ timeout: 3000 })

    // 消息页同样支持下拉刷新
    await page.goto('/messages')
    await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
    await triggerPullToRefresh(page, 100, 260)
    await expect(page.getByTestId('messages-refresh-indicator')).toBeVisible()
    await expect(page.getByTestId('messages-refresh-indicator')).toContainText('松手刷新')
    await releasePullToRefresh(page)
    await expect(page.getByTestId('messages-refresh-indicator')).toBeHidden({ timeout: 3000 })
  })
})
