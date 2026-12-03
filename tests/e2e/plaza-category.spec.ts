/**
 * V1.3-4b 广场四频道 / 内容分区与搜索探索页 E2E（docs/data/v1.3-4-plaza-search-metrics.md §1–§2、§4.5，local 模式）：
 * 1. 四频道顺序（发现 / 关注 / 同城 / 引力精选）；引力精选只出加精帖且都带「精选」角标；分区胶囊过滤；
 *    发帖抽屉缺省推导分区、手动改「学习站」后发布，在「学习站」筛选下能看到；手动选「精选视频」却没附视频就地拦下。
 * 2. 探索页：空输入展示热榜（话题 + 帖子，不出任何数值）；点热门话题按 #话题 搜；输入 1 个字给本机联想（历史 + 话题）。
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import { enterAsRegistered, expect, shot, test } from './helpers'
import { cards, mineCards, noOverflow, openComposer, openPlaza } from './plaza-helpers'

test.describe('V1.3-4b 广场分区与探索页', () => {
  test('1. 四频道 → 引力精选角标 → 分区筛选 → 发帖选分区', async ({ page, context }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await openPlaza(page)

    const tabs = page.getByTestId('plaza-feed-tabs').getByRole('tab')
    await expect(tabs).toHaveText(['发现', '关注', '同城', '引力精选'])

    // 引力精选：只出加精帖，每张都带「精选」角标，读屏名里有「引力精选」
    await page.getByTestId('plaza-tab-featured').click()
    await expect(page.getByTestId('plaza-tab-featured')).toHaveAttribute('aria-selected', 'true')
    await expect(cards(page).first()).toBeVisible()
    const featuredCount = await cards(page).count()
    expect(featuredCount).toBeGreaterThan(0)
    await expect(page.getByTestId('post-card-featured')).toHaveCount(featuredCount)
    await expect(cards(page).first()).toHaveAttribute('aria-label', /引力精选/)
    await noOverflow(page)
    await shot(page, testInfo, 'v1.3-4b-plaza-featured')

    // 回到同城：分区胶囊（全部 + 6 个分区），选「学习站」后再切回全部
    await page.getByTestId('plaza-tab-local').click()
    await page.getByTestId('plaza-city').selectOption('')
    const categories = page.getByTestId('plaza-categories')
    await expect(categories.getByRole('radio')).toHaveText(['全部', '精选视频', '学习站', '生活分享', '城市探索', '运动户外', '约局返图'])

    // 发帖：缺省按内容推导（纯文字、无切片 → 生活分享），手动改成学习站
    const c = await openComposer(page)
    const picker = c.getByTestId('composer-categories')
    await expect(picker.getByRole('radio', { name: '生活分享' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByTestId('composer-category-hint')).toContainText('自动归类')
    // 手动选精选视频却没附视频：就地拦下，不发出去
    await picker.getByRole('radio', { name: '精选视频' }).click()
    await c.getByTestId('composer-text').fill('今晚自习打卡：把秋招算法题刷完 20 道')
    await c.getByTestId('composer-publish').click()
    await expect(c.getByTestId('composer-category-error')).toContainText('需要附一段视频')
    await picker.getByRole('radio', { name: '学习站' }).click()
    await expect(c.getByTestId('composer-category-error')).toHaveCount(0)
    await c.getByTestId('composer-publish').click()
    await expect(page.getByTestId('post-composer')).toHaveCount(0, { timeout: 15_000 })
    await expect(mineCards(page).first()).toBeVisible()

    await categories.getByRole('radio', { name: '学习站' }).click()
    await expect(categories.getByRole('radio', { name: '学习站' })).toHaveAttribute('aria-checked', 'true')
    await expect(mineCards(page)).toHaveCount(1)
    await categories.getByRole('radio', { name: '运动户外' }).click()
    await expect(mineCards(page)).toHaveCount(0)
  })

  test('2. 探索页：热榜 → 点话题按 #话题 搜 → 输入 1 个字给本机联想', async ({ page, context }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await openPlaza(page)
    await page.getByTestId('plaza-search-entry').click()
    await expect(page.getByTestId('search-page')).toBeVisible()

    // 空输入：最近搜索（无历史时一行说明）+ 广场热榜
    await expect(page.getByTestId('search-history-empty')).toBeVisible()
    const board = page.getByTestId('search-trending')
    await expect(board).toBeVisible()
    await expect(page.getByTestId('search-trending-post').first()).toBeVisible()
    // 只给排名与「热 / 新」标记，不出现任何热度数、人数
    await expect(board).not.toContainText(/\d+\s*(人|次|热度)/)
    await noOverflow(page)
    await shot(page, testInfo, 'v1.3-4b-search-explore')

    const topic = page.getByTestId('search-trending-topic').first()
    const hasTopic = (await topic.count()) > 0
    if (hasTopic) {
      const tag = /#(\S+?)(，|$)/.exec((await topic.getAttribute('aria-label')) ?? '')?.[1] ?? ''
      expect(tag).not.toBe('')
      await topic.click()
      await expect(page.getByTestId('search-input')).toHaveValue(tag)
      await expect(page).toHaveURL(/tag=/)
      // 回到空输入：刚才的话题进了最近搜索
      await page.getByTestId('search-clear').click()
    } else {
      await page.getByTestId('search-input').fill('咖啡')
      await page.getByTestId('search-submit').click()
      await expect(page.getByTestId('search-tabs')).toBeVisible()
      await page.getByTestId('search-clear').click()
    }
    await expect(page.getByTestId('search-history-item').first()).toBeVisible()
    const first = (await page.getByTestId('search-history-item').first().innerText()).trim()

    // 输入 1 个字：本机联想（不发请求，不进历史）
    await page.getByTestId('search-input').fill([...first.replace(/^#/, '')][0]!)
    const suggest = page.getByTestId('search-suggestions')
    await expect(suggest).toBeVisible()
    await expect(page.getByTestId('search-suggestion').first()).toBeVisible()
    await page.getByTestId('search-suggestion').first().click()
    await expect(page.getByTestId('search-tabs')).toBeVisible()
  })
})
