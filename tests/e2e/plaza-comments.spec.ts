/**
 * M3.5-3b 帖子评论区 E2E（local 模式，DATA §26.3）。
 * mobile（webkit 375）与 desktop（chromium 1280）各跑一遍；零 console error 由 helpers 的自动 fixture 断言。
 * ≥1024：评论区在右栏（rail），输入区常驻；<1024：评论区在正文后（inline），点入口或操作条「评论」换出输入区。
 * 演示数据：热帖 demo-p-sh-2（154 条，第一页第 9 条一级评论带 28 条回复），空帖 demo-p-sh-8。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, test, toasts, wide } from './helpers'
import { cards, narrow, noOverflow, openPlaza } from './plaza-helpers'

const HOT = 'demo-p-sh-2'
const EMPTY = 'demo-p-sh-8'

test.beforeEach(async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

/** 点广场卡片进详情（演示帖按 id 找） */
async function openPost(page: Page, id: string): Promise<void> {
  const card = page.locator(`[data-testid="post-card"][data-post-id="${id}"]`)
  await expect(card).toBeVisible()
  await card.click()
  await expect(page).toHaveURL(new RegExp(`/plaza/${id}$`))
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await expect(page.getByTestId('post-comments')).toBeVisible()
  await expect(page.getByTestId('comments-skeleton')).toHaveCount(0)
}

const threads = (page: Page): Locator => page.getByTestId('comment-thread')
const commentById = (page: Page, id: string): Locator => page.locator(`#comment-${id}`)
const input = (page: Page): Locator => page.getByTestId('comment-input')
const dock = (page: Page): Locator => page.locator('[data-testid="comment-composer"][data-variant="dock"]')

/** 区头上的数量；没有评论时是空串 */
async function headCount(page: Page): Promise<number> {
  const text = ((await page.getByTestId('comments-total').textContent()) ?? '').replace(/[^\d]/g, '')
  return text === '' ? 0 : Number(text)
}

/** 操作条「评论」按钮上的数量（<1024 写评论时操作条暂时不在，调用方保证它在） */
async function barCount(page: Page): Promise<number> {
  const label = (await page.getByTestId('post-comment').getAttribute('aria-label')) ?? ''
  const m = label.match(/(\d+)\s*条/)
  return m ? Number(m[1]) : 0
}

/** 区头与操作条的数量一致，返回该数 */
async function expectCountsAgree(page: Page): Promise<number> {
  await expect.poll(async () => (await headCount(page)) === (await barCount(page))).toBe(true)
  return headCount(page)
}

/** 让输入区可用：≥1024 常驻右栏；<1024 点「说点什么」入口换出贴底输入区 */
async function openInput(page: Page): Promise<void> {
  if (wide(page)) {
    await expect(input(page)).toBeVisible()
    return
  }
  if (await input(page).isVisible()) return
  await page.getByTestId('comment-entry').click()
  await expect(dock(page)).toBeVisible()
  await expect(input(page)).toBeFocused()
}

/** 写一条并回车发送；等输入框清空（成功）。 */
async function sendComment(page: Page, text: string): Promise<void> {
  await openInput(page)
  await input(page).fill(text)
  await input(page).press('Enter')
  // ≥1024 输入框留在右栏、清空；<1024 发送成功后输入区收起
  if (wide(page)) await expect(input(page)).toHaveValue('', { timeout: 10_000 })
  else await expect(dock(page)).toHaveCount(0, { timeout: 10_000 })
}

/** 手机发送成功后输入区收起、操作条换回 */
async function expectDockClosed(page: Page): Promise<void> {
  if (narrow(page) || !wide(page)) {
    await expect(dock(page)).toHaveCount(0)
    await expect(page.getByTestId('post-like')).toBeVisible()
  }
}

/** 某一行的作者代号（行内第一个 truncate 的 span） */
async function authorOf(row: Locator): Promise<string> {
  return ((await row.locator('p span.truncate').first().textContent()) ?? '').trim()
}

test('C1. 发一级评论：插在最前、data-mine、区头与操作条数量都 +1；回车直接发送', async ({ page }, testInfo) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  expect(before).toBe(154)
  const text = '这是我的第一条评论 E2E'
  await sendComment(page, text)
  await expectDockClosed(page)
  const first = threads(page).first().getByTestId('comment')
  await expect(first).toHaveAttribute('data-mine', 'true')
  await expect(first).toHaveAttribute('data-demo', 'false')
  await expect(first.getByTestId('comment-text')).toHaveText(text)
  await expect(first.getByTestId('comment-tag-mine')).toHaveText(/我/)
  await expect(first.getByTestId('comment-tag-author')).toHaveCount(0)
  await expect(threads(page).first()).toHaveAttribute('data-reply-count', '0')
  await expect.poll(() => headCount(page)).toBe(before + 1)
  expect(await expectCountsAgree(page)).toBe(before + 1)
  await expect(page.getByTestId('comments-announce')).toContainText('评论已发出')
  // 自己的评论有「删除」没有「更多」
  await expect(first.getByTestId('comment-delete')).toBeVisible()
  await expect(first.getByTestId('comment-more')).toHaveCount(0)
  await noOverflow(page)
  if (wide(page)) {
    await expect(page.getByTestId('rail-comments').getByTestId('post-comments')).toHaveAttribute('data-layout', 'rail')
    // 右栏里输入区常驻，发完仍在、已清空
    await expect(input(page)).toHaveValue('')
  } else {
    await expect(page.getByTestId('post-comments')).toHaveAttribute('data-layout', 'inline')
  }
  await page.screenshot({ path: testInfo.outputPath(`comments-sent-${testInfo.project.name}.png`) })
})

test('C2. 回复一级评论：进该组回复里、reply-count +1、总数 +1；回复没有「回复 某人」前缀', async ({ page }) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  const thread = threads(page).filter({ has: page.locator('[data-testid="comment"]') }).first()
  const topId = (await thread.getAttribute('data-comment-id')) ?? ''
  const replyCount = Number((await thread.getAttribute('data-reply-count')) ?? '0')
  await thread.getByTestId('comment').getByTestId('comment-reply-button').click()
  if (!wide(page)) await expect(dock(page)).toBeVisible()
  await expect(page.getByTestId('comment-reply-hint')).toBeVisible()
  await expect(input(page)).toBeFocused()
  await input(page).fill('回复这一条')
  await input(page).press('Enter')
  const mine = page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"] [data-testid="comment-reply"][data-mine="true"]`)
  await expect(mine).toHaveCount(1)
  await expect(mine.getByTestId('comment-text')).toContainText('回复这一条')
  await expect(mine.getByTestId('comment-reply-to')).toHaveCount(0)
  await expect(page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"]`)).toHaveAttribute('data-reply-count', String(replyCount + 1))
  await expectDockClosed(page)
  await expect(page.getByTestId('comment-reply-hint')).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(before + 1)
  await expect(page.getByTestId('comments-announce')).toContainText('回复已发出')
})

test('C3. 回复某条回复：显示「回复 某代号」，代号与被回复那条一致，仍归在同一组', async ({ page }) => {
  await openPost(page, HOT)
  const thread = threads(page).nth(8)
  await expect(thread).toHaveAttribute('data-reply-count', '28')
  const topId = (await thread.getAttribute('data-comment-id')) ?? ''
  const target = thread.getByTestId('comment-reply').first()
  const targetName = await authorOf(target)
  expect(targetName).not.toBe('')
  await target.getByTestId('comment-reply-button').click()
  await expect(page.getByTestId('comment-reply-hint')).toContainText(`回复 ${targetName}`)
  await input(page).fill('回复一条回复')
  await input(page).press('Enter')
  const mine = thread.locator('[data-testid="comment-reply"][data-mine="true"]')
  await expect(mine).toHaveCount(1)
  await expect(mine.getByTestId('comment-reply-to')).toContainText(`回复 ${targetName}`)
  await expect(mine.getByTestId('comment-text')).toContainText('回复一条回复')
  await expect(page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"]`)).toHaveAttribute('data-reply-count', '29')
  // 一级评论组数量不变（没有新增一级评论）
  await expect(page.locator(`[data-testid="comment"][data-mine="true"]`)).toHaveCount(0)
})

test('C4. 取消回复：提示条消失、输入框恢复「说点什么」、草稿保留', async ({ page }) => {
  await openPost(page, HOT)
  const row = threads(page).first().getByTestId('comment')
  const name = await authorOf(row)
  await row.getByTestId('comment-reply-button').click()
  await expect(page.getByTestId('comment-reply-hint')).toContainText(`回复 ${name}`)
  await expect(input(page)).toHaveAttribute('placeholder', '写下你的回复')
  await input(page).fill('先写着')
  await page.getByTestId('comment-reply-cancel').click()
  await expect(page.getByTestId('comment-reply-hint')).toHaveCount(0)
  await expect(input(page)).toHaveAttribute('placeholder', '说点什么')
  await expect(input(page)).toHaveValue('先写着')
  // 取消后再发，是一级评论
  await input(page).press('Enter')
  await expect(threads(page).first().getByTestId('comment')).toHaveAttribute('data-mine', 'true')
})

test('C5. 删自己的评论：「先不」可取消；有回复时写明连带，确定后整组消失、数量对上', async ({ page }, testInfo) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  await sendComment(page, '我要被删的一级评论')
  const top = threads(page).first()
  const topId = (await top.getAttribute('data-comment-id')) ?? ''
  // 自己给自己的评论回一条
  await top.getByTestId('comment').getByTestId('comment-reply-button').click()
  await input(page).fill('我的回复也会被连带删掉')
  await input(page).press('Enter')
  const thread = page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"]`)
  await expect(thread).toHaveAttribute('data-reply-count', '1')
  expect(await expectCountsAgree(page)).toBe(before + 2)

  const row = thread.getByTestId('comment')
  await row.getByTestId('comment-delete').click()
  const confirmRow = row.getByTestId('comment-delete-confirm-row')
  await expect(confirmRow).toContainText('它下面的回复也会一起删掉')
  await page.screenshot({ path: testInfo.outputPath(`comments-delete-confirm-${testInfo.project.name}.png`) })
  // 先不
  await confirmRow.getByRole('button', { name: '先不' }).click()
  await expect(confirmRow).toHaveCount(0)
  await expect(thread).toBeVisible()
  expect(await expectCountsAgree(page)).toBe(before + 2)
  // 确定
  await row.getByTestId('comment-delete').click()
  await row.getByTestId('comment-delete-confirm').click()
  await expect(thread).toHaveCount(0)
  await expect(commentById(page, topId)).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(before)
})

test('C5b. 删自己的一条回复：只少这一条，一级评论与 reply-count 对上', async ({ page }) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  const thread = threads(page).first()
  const topId = (await thread.getAttribute('data-comment-id')) ?? ''
  const n = Number((await thread.getAttribute('data-reply-count')) ?? '0')
  await thread.getByTestId('comment').getByTestId('comment-reply-button').click()
  await input(page).fill('回复后又删')
  await input(page).press('Enter')
  const mine = page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"] [data-testid="comment-reply"][data-mine="true"]`)
  await expect(mine).toHaveCount(1)
  await mine.getByTestId('comment-delete').click()
  await expect(mine.getByTestId('comment-delete-confirm-row')).toContainText('删了找不回来')
  await mine.getByTestId('comment-delete-confirm').click()
  await expect(mine).toHaveCount(0)
  await expect(page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"]`)).toHaveAttribute('data-reply-count', String(n))
  expect(await expectCountsAgree(page)).toBe(before)
})

test('C6. 举报演示评论：选理由后就地消失、数量 -1、提示「已收到举报」；刷新后仍不在', async ({ page }, testInfo) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  // 选没有回复的一级评论，数量只少一条
  const thread = page.locator('[data-testid="comment-thread"][data-reply-count="0"]').first()
  const id = (await thread.getAttribute('data-comment-id')) ?? ''
  await thread.getByTestId('comment').getByTestId('comment-more').click()
  const sheet = page.getByTestId('safety-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByTestId('safety-block')).toContainText('拉黑')
  await sheet.getByTestId('safety-report').click()
  await expect(sheet).toContainText('举报这条评论')
  await page.screenshot({ path: testInfo.outputPath(`comments-report-${testInfo.project.name}.png`) })
  await sheet.getByTestId('safety-reason').first().click()
  await expect(toasts(page).filter({ hasText: '已收到举报' })).toBeVisible()
  await expect(sheet).toHaveCount(0)
  await expect(commentById(page, id)).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(before - 1)
  await page.reload()
  await expect(page.getByTestId('post-comments')).toBeVisible()
  await expect(threads(page).first()).toBeVisible()
  await expect(commentById(page, id)).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(before - 1)
})

test('C7. 拉黑评论作者：确认页后该评论消失、数量减少（拉黑不持久化，不测刷新）', async ({ page }) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  const thread = threads(page).first()
  const id = (await thread.getAttribute('data-comment-id')) ?? ''
  await thread.getByTestId('comment').getByTestId('comment-more').click()
  const sheet = page.getByTestId('safety-sheet')
  await sheet.getByTestId('safety-block').click()
  await expect(sheet.getByTestId('safety-block-effects')).toBeVisible()
  await sheet.getByTestId('safety-block-confirm').click()
  await expect(toasts(page).filter({ hasText: /^已拉黑/ })).toBeVisible()
  await expect(commentById(page, id)).toHaveCount(0)
  const after = await expectCountsAgree(page)
  expect(after).toBeLessThan(before)
  // 不测刷新：DATA §25.3 定了拉黑记录本轮不持久化（M4-1 做），刷新后对演示作者的拉黑会失效
})

test('C8. 加载更多直到「没有更多了」：评论 id 不重复，数量不少于总数的一级部分', async ({ page }) => {
  await openPost(page, HOT)
  const loadedCount = async () => {
    const first = threads(page).first()
    if ((await first.count()) === 0) return 0
    const setsize = await first.getAttribute('aria-setsize')
    return setsize ? Number(setsize) : threads(page).count()
  }
  await expect(threads(page)).toHaveCount(20)
  await expect(page.getByTestId('comments-end')).toHaveCount(0)
  for (let i = 0; i < 20; i += 1) {
    if ((await page.getByTestId('comments-end').count()) > 0) break
    const more = page.getByTestId('comments-more')
    await more.scrollIntoViewIfNeeded()
    const n = await loadedCount()
    await more.click()
    await expect.poll(loadedCount).toBeGreaterThan(n)
  }
  await expect(page.getByTestId('comments-end')).toBeVisible()
  await expect(page.getByTestId('comments-more')).toHaveCount(0)

  const totalLoaded = await loadedCount()
  expect(totalLoaded).toBeGreaterThan(20)

  // 超过 40 组启用虚拟滚动：从头到尾扫一遍挂载窗口，收齐全部一级评论 id 与回复数（DATA §40.3）
  const seen = new Map<string, number>()
  const collectVisible = async () => {
    const batch = await threads(page).evaluateAll((els) =>
      els.map((e) => ({
        id: e.getAttribute('data-comment-id') ?? '',
        replyCount: Number(e.getAttribute('data-reply-count') ?? '0'),
      })),
    )
    expect(new Set(batch.map((item) => item.id)).size).toBe(batch.length)
    for (const item of batch) {
      if (item.id) seen.set(item.id, item.replyCount)
    }
  }

  const scroller = await page.evaluate(() => {
    const rail = document.querySelector<HTMLElement>('[data-testid="comments-scroll"]')
    if (rail && rail.scrollHeight > rail.clientHeight) {
      return { kind: 'rail' as const, max: rail.scrollHeight - rail.clientHeight, step: Math.max(250, Math.floor(rail.clientHeight * 0.6)) }
    }
    return {
      kind: 'window' as const,
      max: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
      step: Math.max(250, Math.floor(window.innerHeight * 0.6)),
    }
  })

  for (let pos = 0; ; pos += scroller.step) {
    const clamped = Math.min(pos, scroller.max)
    await page.evaluate(
      ({ kind, y }) => {
        if (kind === 'rail') {
          const rail = document.querySelector<HTMLElement>('[data-testid="comments-scroll"]')
          if (rail) rail.scrollTop = y
        } else {
          window.scrollTo(0, y)
        }
        return new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      },
      { kind: scroller.kind, y: clamped },
    )
    await page.waitForTimeout(80)
    await collectVisible()
    if (clamped >= scroller.max) break
  }

  expect(seen.size).toBe(totalLoaded)
  expect(seen.size).toBeGreaterThan(20)
  // 一级评论数 + 各组回复数 === 区头数量（预览之外的回复没展开前不在 DOM，但 reply-count 计入）
  const replySum = [...seen.values()].reduce((s, n) => s + n, 0)
  expect(seen.size + replySum).toBe(await headCount(page))
  await noOverflow(page)
})

test('C9. 展开 28 条回复：先看到 3 条，点「展开其余」后补齐到 28 条，展开按钮消失', async ({ page }) => {
  await openPost(page, HOT)
  const thread = threads(page).nth(8)
  await expect(thread).toHaveAttribute('data-reply-count', '28')
  await expect(thread.getByTestId('comment-reply')).toHaveCount(3)
  const expand = thread.getByTestId('comment-expand')
  await expect(expand).toContainText('展开其余 25 条回复')
  for (let i = 0; i < 5; i += 1) {
    if ((await expand.count()) === 0) break
    await expand.scrollIntoViewIfNeeded()
    const n = await thread.getByTestId('comment-reply').count()
    await expand.click()
    await expect.poll(() => thread.getByTestId('comment-reply').count()).toBeGreaterThan(n)
  }
  await expect(thread.getByTestId('comment-reply')).toHaveCount(28)
  await expect(expand).toHaveCount(0)
  const ids = await thread.getByTestId('comment-reply').evaluateAll((els) => els.map((e) => e.getAttribute('data-comment-id')))
  expect(new Set(ids).size).toBe(28)
  await noOverflow(page)
})

test('C10. 敏感词：错误显示在输入框下（comment-error）、草稿保留、没发出去；改掉后能发', async ({ page }, testInfo) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  await openInput(page)
  await input(page).fill('来赌博吧')
  await input(page).press('Enter')
  const err = page.getByTestId('comment-error')
  await expect(err).toContainText('敏感词「赌博」')
  await expect(input(page)).toHaveValue('来赌博吧')
  await expect(input(page)).toHaveAttribute('aria-invalid', 'true')
  // 错误在输入框下方
  const boxIn = (await input(page).boundingBox())!
  const boxErr = (await err.boundingBox())!
  expect(boxErr.y).toBeGreaterThanOrEqual(boxIn.y + boxIn.height - 1)
  await expect(toasts(page).filter({ hasText: '敏感词' })).toHaveCount(0)
  await expect(page.locator('[data-testid="comment"][data-mine="true"]')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath(`comments-sensitive-${testInfo.project.name}.png`) })
  // 零宽字符拆开的敏感词同样被拦（源码里用 \u 转义）
  await input(page).fill('来赌\u200b博吧')
  await input(page).press('Enter')
  await expect(err).toContainText('敏感词')
  // 改掉之后能发，错误清空
  await input(page).fill('来打球吧')
  await input(page).press('Enter')
  await expect(page.locator('[data-testid="comment"][data-mine="true"]')).toHaveCount(1)
  expect(await expectCountsAgree(page)).toBe(before + 1)
})

test('C11. 连发：第 6 条触发频控轻提示，草稿保留、数量只增加 5', async ({ page }) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  for (let i = 1; i <= 5; i += 1) {
    await sendComment(page, `连发第 ${i} 条`)
    await expect.poll(() => threads(page).first().getByTestId('comment-text').textContent()).toContain(`连发第 ${i} 条`)
  }
  await openInput(page)
  await input(page).fill('连发第 6 条')
  await input(page).press('Enter')
  await expect(toasts(page).filter({ hasText: '评论得太勤了' })).toBeVisible()
  await expect(input(page)).toHaveValue('连发第 6 条')
  await expect(page.getByTestId('comment-error')).toHaveText('')
  await expect(page.locator('[data-testid="comment"][data-mine="true"]')).toHaveCount(5)
  await expect.poll(() => headCount(page)).toBe(before + 5)
})

test('C12. 刷新后本人评论（含回复）与举报隐藏仍在', async ({ page }) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  // 举报一条
  const thread = page.locator('[data-testid="comment-thread"][data-reply-count="0"]').first()
  const reportedId = (await thread.getAttribute('data-comment-id')) ?? ''
  await thread.getByTestId('comment').getByTestId('comment-more').click()
  await page.getByTestId('safety-report').click()
  await page.getByTestId('safety-reason').first().click()
  await expect(commentById(page, reportedId)).toHaveCount(0)
  await expect(page.getByTestId('safety-sheet')).toHaveCount(0)
  // 发一条一级与一条回复
  await sendComment(page, '刷新后还在的一级评论')
  const top = threads(page).first()
  const topId = (await top.getAttribute('data-comment-id')) ?? ''
  await top.getByTestId('comment').getByTestId('comment-reply-button').click()
  await input(page).fill('刷新后还在的回复')
  await input(page).press('Enter')
  await expect(page.locator(`#comment-${topId} ~ * [data-testid="comment-reply"], [data-comment-id="${topId}"] [data-testid="comment-reply"][data-mine="true"]`).first()).toBeVisible()
  const total = await expectCountsAgree(page)
  expect(total).toBe(before - 1 + 2)

  await page.reload()
  await expect(page.getByTestId('post-comments')).toBeVisible()
  await expect(threads(page).first()).toBeVisible()
  const topAfter = page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"]`)
  await expect(topAfter.getByTestId('comment')).toHaveAttribute('data-mine', 'true')
  await expect(topAfter.getByTestId('comment-text').first()).toHaveText('刷新后还在的一级评论')
  await expect(topAfter.getByTestId('comment-reply')).toHaveCount(1)
  await expect(topAfter.getByTestId('comment-reply').getByTestId('comment-text')).toContainText('刷新后还在的回复')
  await expect(commentById(page, reportedId)).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(total)
})

test('C13. 空帖：显示 comments-empty，区头无数字；发第一条后空状态消失', async ({ page }, testInfo) => {
  await openPost(page, EMPTY)
  await expect(page.getByTestId('comments-empty')).toBeVisible()
  // 手机上区头下已有入口，空状态没有气泡图标；右栏有
  await expect(page.getByTestId('comments-empty').locator('svg')).toHaveCount(wide(page) ? 1 : 0)
  await expect(page.getByTestId('comment-thread')).toHaveCount(0)
  await expect(page.getByTestId('comments-error')).toHaveCount(0)
  expect(await headCount(page)).toBe(0)
  await expect(page.getByTestId('post-comment')).toHaveAttribute('aria-label', '评论')
  await page.screenshot({ path: testInfo.outputPath(`comments-empty-${testInfo.project.name}.png`) })
  await sendComment(page, '空帖的第一条')
  await expect(page.getByTestId('comments-empty')).toHaveCount(0)
  await expect(threads(page)).toHaveCount(1)
  await expect(page.getByTestId('comments-end')).toBeVisible()
  expect(await expectCountsAgree(page)).toBe(1)
})

test('C14. 极端文本：200 字无空格长串与连续表情、非中文字符，评论区与页面不撑破（scrollWidth === clientWidth）', async ({ page }, testInfo) => {
  await openPost(page, EMPTY)
  const longWord = 'W'.repeat(200)
  const emojis = '\u{1F600}'.repeat(60) // 120 个 UTF-16 单元，一律是连续表情
  const url = `https://example.com/${'a'.repeat(160)}`.slice(0, 200)
  const arabic = 'مرحبا بالعالم '.repeat(10).trim().slice(0, 190)
  for (const text of [longWord, emojis, url, arabic]) await sendComment(page, text)
  await expect(page.locator('[data-testid="comment"][data-mine="true"]')).toHaveCount(4)
  // 回复里也放长串
  await threads(page).first().getByTestId('comment').getByTestId('comment-reply-button').click()
  await input(page).fill(longWord)
  await input(page).press('Enter')
  await expect(threads(page).first().getByTestId('comment-reply')).toHaveCount(1)

  await noOverflow(page)
  const widths = await page.evaluate(() => {
    const pick = (el: Element | null) => (el ? { sw: el.scrollWidth, cw: el.clientWidth } : null)
    return {
      doc: pick(document.documentElement),
      section: pick(document.querySelector('[data-testid="post-comments"]')),
      scroll: pick(document.querySelector('[data-testid="comments-scroll"]')),
      list: pick(document.querySelector('[data-testid="comment-list"]')),
      texts: [...document.querySelectorAll('[data-testid="comment-text"]')].map((e) => pick(e)),
    }
  })
  for (const [name, v] of Object.entries({ doc: widths.doc, scroll: widths.scroll })) {
    if (v) expect(v.sw, `${name} 横向溢出`).toBe(v.cw)
  }
  // 列表本身：每行有意用 -mx-2 + px-2 让键盘焦点描边向两侧各让出 8，ul 的 scrollWidth 因此比 clientWidth 大 8；
  // 这 8 在外层 px-4 的留白里，不是真溢出（外层 scroll/section 与 rects 都已断言没有）。超过 8 才算撑破
  // 手机上 section 直接包着 ul（没有自己的 px），同理
  for (const [name, v] of Object.entries({ section: widths.section, list: widths.list })) {
    if (v) expect(v.sw - v.cw, `${name} 横向溢出（允许焦点描边让出的 8）`).toBeLessThanOrEqual(8)
  }
  for (const v of widths.texts) expect(v!.sw).toBeLessThanOrEqual(v!.cw)
  // 每条评论都在视口宽度内
  const vw = page.viewportSize()!.width
  const rects = await page.locator('[data-testid="comment"], [data-testid="comment-reply"]').evaluateAll((els) =>
    els.map((e) => ({ l: e.getBoundingClientRect().left, r: e.getBoundingClientRect().right })),
  )
  for (const r of rects) {
    expect(r.l).toBeGreaterThanOrEqual(0)
    expect(r.r).toBeLessThanOrEqual(vw)
  }
  await page.screenshot({ path: testInfo.outputPath(`comments-extreme-${testInfo.project.name}.png`), fullPage: true })
})

test('C14b. 满 200 字：计数「200 / 200」显示，201 字时红色计数且发送被挡；180 字前不显示计数', async ({ page }) => {
  await openPost(page, EMPTY)
  await openInput(page)
  const count = page.getByTestId('comment-count')
  await input(page).fill('a'.repeat(179))
  await expect(count).toHaveClass(/sr-only/)
  await input(page).fill('a'.repeat(180))
  await expect(count).not.toHaveClass(/sr-only/)
  await expect(count).toContainText('180 / 200')
  // 输入框最高 148（5 个行高 + 上下 9）：长串撑满后在框里滚动，不再长高
  await input(page).fill('W'.repeat(199))
  const h = (await input(page).boundingBox())!.height
  expect(h).toBeLessThanOrEqual(148.5)
  expect(h).toBeGreaterThan(44)
  expect(await input(page).evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await input(page).fill('a'.repeat(201))
  await expect(count).toContainText('201 / 200')
  await expect(page.getByTestId('comment-send')).toHaveAttribute('aria-disabled', 'true')
  await input(page).press('Enter')
  await expect(page.getByTestId('comment-thread')).toHaveCount(0)
  await input(page).fill('a'.repeat(200))
  await input(page).press('Enter')
  await expect(page.getByTestId('comment-thread')).toHaveCount(1)
})

test('C15. 手机：占位条触发「遮罩 + 贴键盘输入条」，点遮罩/Esc 收起并保留草稿、操作条不动；桌面：右栏输入区常驻，无入口按钮', async ({ page }) => {
  await openPost(page, HOT)
  if (wide(page)) {
    await expect(page.getByTestId('rail-comments')).toBeVisible()
    await expect(input(page)).toBeVisible()
    await expect(page.getByTestId('comment-entry')).toHaveCount(0)
    await expect(page.getByTestId('comment-entry-composing')).toHaveCount(0)
    await expect(page.getByRole('complementary', { name: '位置与玩法' })).toHaveCount(0)
    // 右栏不是 complementary 地标，是有名字的区域「评论」
    await expect(page.getByRole('region', { name: '评论' })).toBeVisible()
    await expect(page.getByRole('complementary')).toHaveCount(0)
    // 右栏输入区与中栏操作条同时存在
    await expect(page.getByTestId('post-like')).toBeVisible()
    return
  }
  await expect(page.getByTestId('rail-comments')).toBeHidden()
  await expect(dock(page)).toHaveCount(0)
  await page.getByTestId('post-comment').click()
  await expect(page.getByTestId('comment-overlay')).toBeVisible()
  await expect(page.getByTestId('comment-overlay-backdrop')).toBeVisible()
  await expect(dock(page)).toBeVisible()
  await expect(input(page)).toBeFocused()
  // 底部帖子操作条保持原地不动，不再被替换为输入区（V1.4-2 三分法）
  await expect(page.getByTestId('post-like')).toBeVisible()
  // 草稿在点遮罩收起后保留
  await input(page).fill('没写完')
  await page.getByTestId('comment-overlay-backdrop').click({ position: { x: 20, y: 120 } })
  await expect(dock(page)).toHaveCount(0, { timeout: 3_000 })
  await expect(page.getByTestId('comment-overlay')).toHaveCount(0)
  await expect(page.getByTestId('post-like')).toBeVisible()
  await expect(page.getByTestId('comment-entry')).toContainText('没写完')
  // 点入口回来草稿还在；Esc 收起
  await page.getByTestId('comment-entry').click()
  await expect(input(page)).toHaveValue('没写完')
  await input(page).press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(page.getByTestId('post-like')).toBeVisible()
  // 从入口打开的输入区按 Esc 收起后，焦点回到入口
  await expect(page.getByTestId('comment-entry')).toBeFocused()
})

test('C16. 评论区不影响帖子自身：同感、收藏照常；详情页同时只开一个安全抽屉', async ({ page }) => {
  await openPost(page, HOT)
  await page.getByTestId('post-like').click()
  await expect(page.getByTestId('post-like')).toHaveAttribute('aria-pressed', 'true')
  const row = threads(page).first().getByTestId('comment')
  await row.getByTestId('comment-more').click()
  await expect(page.getByTestId('safety-sheet')).toHaveCount(1)
  await expect(page.getByTestId('safety-sheet')).toContainText('举报')
  await page.getByRole('button', { name: '取消' }).click()
  await expect(page.getByTestId('safety-sheet')).toHaveCount(0)
  // 帖子自己的「更多」打开的是帖子的抽屉
  await page.getByTestId('post-more').click()
  await expect(page.getByTestId('safety-sheet')).toHaveCount(1)
  await page.getByTestId('safety-report').click()
  await expect(page.getByTestId('safety-sheet')).toContainText('举报这篇帖子')
})

test('C17. 评论列表加载：skeleton 之后出现列表；热帖前 20 组；演示评论带「演示」', async ({ page }) => {
  await openPost(page, HOT)
  await expect(page.getByTestId('comment-list')).toBeVisible()
  await expect(page.getByTestId('comments-error')).toHaveCount(0)
  await expect(threads(page)).toHaveCount(20)
  const demo = await page.locator('[data-testid="comment"][data-demo="true"]').count()
  expect(demo).toBe(20)
  await expect(threads(page).first().getByTestId('comment')).toContainText('演示')
  await expect(page.getByTestId('comments-more')).toBeVisible()
  await expect(cards(page)).toHaveCount(0) // 详情页没有广场卡片列表
})

test.describe('减弱动效', () => {
  test.use({ reducedMotion: 'reduce' })

  test('C18. reducedMotion: reduce 下发评论、回复、删除流程照常', async ({ page }) => {
    await openPost(page, HOT)
    const before = await expectCountsAgree(page)
    await sendComment(page, '减弱动效下的评论')
    const topId = (await threads(page).first().getAttribute('data-comment-id')) ?? ''
    const top = page.locator(`[data-testid="comment-thread"][data-comment-id="${topId}"]`)
    await expect(top.getByTestId('comment-text')).toContainText('减弱动效下的评论')
    await top.getByTestId('comment').getByTestId('comment-reply-button').click()
    await input(page).fill('减弱动效下的回复')
    await input(page).press('Enter')
    await expect(top.getByTestId('comment-reply')).toHaveCount(1)
    expect(await expectCountsAgree(page)).toBe(before + 2)
    await top.getByTestId('comment').getByTestId('comment-delete').click()
    await top.getByTestId('comment').getByTestId('comment-delete-confirm').click()
    await expect(top).toHaveCount(0)
    expect(await expectCountsAgree(page)).toBe(before)
    await noOverflow(page)
  })
})

test('C19. 手机：写评论时 comment-entry 换成 comment-entry-composing（高 44）并弹出独立输入浮层；收起后入口回来；回复时说明改成「正在回复 某代号」', async ({ page }, testInfo) => {
  test.skip(wide(page), '只在 <1024 的手机布局下有入口与独立输入浮层')
  await openPost(page, HOT)
  const entry = page.getByTestId('comment-entry')
  const composing = page.getByTestId('comment-entry-composing')
  await expect(entry).toBeVisible()
  await expect(composing).toHaveCount(0)
  expect((await entry.boundingBox())!.height).toBe(44)

  await entry.click()
  await expect(dock(page)).toBeVisible()
  await expect(page.getByTestId('comment-overlay-dock')).toBeVisible()
  await expect(entry).toHaveCount(0)
  await expect(composing).toBeVisible()
  await expect(composing).toHaveText('正在写评论，在下方输入')
  expect((await composing.boundingBox())!.height).toBe(44)
  // 不是按钮、没有可聚焦的东西
  await expect(composing.locator('button, a, [tabindex]')).toHaveCount(0)
  expect(await composing.evaluate((el) => el.tagName)).toBe('P')
  // 独立浮层输入条单行高度紧凑，不替换底层操作条
  await input(page).fill('x')
  const dockBox = (await page.getByTestId('comment-overlay-dock').boundingBox())!
  expect(dockBox.height).toBeGreaterThanOrEqual(56)
  expect(dockBox.height).toBeLessThanOrEqual(72)
  await page.screenshot({ path: testInfo.outputPath(`comments-composing-${testInfo.project.name}.png`) })

  // 收起（Esc）：入口回来，说明消失
  await input(page).fill('')
  await input(page).press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(composing).toHaveCount(0)
  await expect(entry).toBeVisible()
  expect((await entry.boundingBox())!.height).toBe(44)

  // 回复时说明改成「正在回复 某代号」
  const row = threads(page).first().getByTestId('comment')
  const name = await authorOf(row)
  await row.getByTestId('comment-reply-button').click()
  await expect(dock(page)).toBeVisible()
  await expect(composing).toContainText(`正在回复`)
  await expect(composing).toContainText(name)
  await expect(composing).toContainText('在下方输入')
  await expect(entry).toHaveCount(0)
  expect((await composing.boundingBox())!.height).toBe(44)
  await noOverflow(page)
})

test('C20. 回复自己的一条后删掉被回复那条：草稿保留、出现「你回复的那条已经不在了」、没有失败提示；再发送成为一级评论', async ({ page }, testInfo) => {
  await openPost(page, HOT)
  const before = await expectCountsAgree(page)
  await sendComment(page, '我马上要删的一条')
  const top = threads(page).first()
  const topId = (await top.getAttribute('data-comment-id')) ?? ''
  await top.getByTestId('comment').getByTestId('comment-reply-button').click()
  await expect(page.getByTestId('comment-reply-hint')).toBeVisible()
  await input(page).fill('这条回复的对象马上没了')
  // 手机上先点遮罩收起独立输入浮层（草稿与回复对象保留），再删被回复的那条
  if (!wide(page)) {
    await page.getByTestId('comment-overlay-backdrop').click({ position: { x: 20, y: 120 } })
    await expect(dock(page)).toHaveCount(0)
  }
  const row = top.getByTestId('comment')
  await row.getByTestId('comment-delete').click()
  await row.getByTestId('comment-delete-confirm').click()
  await expect(page.locator(`#comment-${topId}`)).toHaveCount(0)
  const gone = toasts(page).filter({ hasText: '你回复的那条已经不在了' })
  await expect(gone).toBeVisible()
  await expect(gone).toContainText('草稿还在')
  await expect(toasts(page).filter({ hasText: /没发出去|评论不存在/ })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath(`comments-reply-gone-${testInfo.project.name}.png`) })
  await expect(page.getByTestId('comment-reply-hint')).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(before)
  // 草稿还在：电脑在输入框里，手机在入口上
  if (wide(page)) await expect(input(page)).toHaveValue('这条回复的对象马上没了')
  else await expect(page.getByTestId('comment-entry')).toContainText('这条回复的对象马上没了')
  // 再发送：成为一级评论（没有「回复 某人」）
  await openInput(page)
  await expect(input(page)).toHaveValue('这条回复的对象马上没了')
  await expect(input(page)).toHaveAttribute('placeholder', '说点什么')
  await input(page).press('Enter')
  const first = threads(page).first().getByTestId('comment')
  await expect(first).toHaveAttribute('data-mine', 'true')
  await expect(first.getByTestId('comment-text')).toHaveText('这条回复的对象马上没了')
  await expect(first.getByTestId('comment-reply-to')).toHaveCount(0)
  expect(await expectCountsAgree(page)).toBe(before + 1)
})

test('C20b. 回复的演示评论被举报：同样提示「你回复的那条已经不在了」，草稿保留', async ({ page }) => {
  test.skip(wide(page), '电脑右栏输入区常驻，举报抽屉打开时无法同时保留回复态以外的差异，C20 已覆盖；这条走手机路径')
  await openPost(page, HOT)
  const thread = page.locator('[data-testid="comment-thread"][data-reply-count="0"]').first()
  const id = (await thread.getAttribute('data-comment-id')) ?? ''
  const row = thread.getByTestId('comment')
  await row.getByTestId('comment-reply-button').click()
  await input(page).fill('回复这条后它被我举报')
  // 先点遮罩收起独立输入浮层（草稿与回复对象保留），再点该评论的「更多」举报
  await page.getByTestId('comment-overlay-backdrop').click({ position: { x: 20, y: 120 } })
  await expect(dock(page)).toHaveCount(0)
  await row.getByTestId('comment-more').click()
  await page.getByTestId('safety-report').click()
  await page.getByTestId('safety-reason').first().click()
  await expect(commentById(page, id)).toHaveCount(0)
  await expect(toasts(page).filter({ hasText: '你回复的那条已经不在了' })).toBeVisible()
  await expect(page.getByTestId('comment-entry')).toContainText('回复这条后它被我举报')
})

test('C21. 小标：自己的评论有「我」、帖子作者的回复有「作者」；窄屏下代号、小标、演示标记不撑破', async ({ page }, testInfo) => {
  await openPost(page, HOT)
  await sendComment(page, '看看我的小标')
  const mine = threads(page).first().getByTestId('comment')
  await expect(mine.getByTestId('comment-tag-mine')).toBeVisible()
  await expect(mine.getByTestId('comment-tag-author')).toHaveCount(0)
  await expect(mine.getByTestId('comment-tag-mine')).toContainText('我')

  // 28 条回复的那组里有帖子作者的回复，展开后都在
  const thread = threads(page).nth(9) // 前面多了一条自己的评论
  await expect(thread).toHaveAttribute('data-reply-count', '28')
  const expand = thread.getByTestId('comment-expand')
  for (let i = 0; i < 5; i += 1) {
    if ((await expand.count()) === 0) break
    await expand.scrollIntoViewIfNeeded()
    const n = await thread.getByTestId('comment-reply').count()
    await expand.click()
    await expect.poll(() => thread.getByTestId('comment-reply').count()).toBeGreaterThan(n)
  }
  const authors = thread.getByTestId('comment-tag-author')
  expect(await authors.count()).toBeGreaterThan(0)
  await expect(authors.first()).toHaveText(/作者/)
  // 作者小标只出现在一个代号上（同一个帖子作者）；「我」小标不在别人的行上
  await expect(thread.locator('[data-testid="comment-reply"][data-mine="false"] [data-testid="comment-tag-mine"]')).toHaveCount(0)
  // 读屏朗读顺序：代号、（作者）、：——sr-only 的「：」在小标之后
  const header = thread
    .locator('[data-testid="comment-reply"]')
    .filter({ has: page.getByTestId('comment-tag-author') })
    .first()
    .locator('p')
    .first()
  const text = ((await header.textContent()) ?? '').replace(/\s+/g, '')
  expect(text).toMatch(/（作者）(演示)?：$/)

  // 头部那行不撑破：每个标记都在行内、整行没有横向溢出
  const bad = await page.evaluate(() => {
    const out: string[] = []
    for (const row of document.querySelectorAll('[data-testid="comment"], [data-testid="comment-reply"]')) {
      const p = row.querySelector('p')
      if (!p) continue
      if (p.scrollWidth > p.clientWidth) out.push(`header overflow ${p.textContent}`)
      const pr = p.getBoundingClientRect()
      for (const tag of p.querySelectorAll('[data-testid^="comment-tag-"]')) {
        const r = tag.getBoundingClientRect()
        if (r.right > pr.right + 0.5 || r.height > 24) out.push(`tag out of row ${tag.textContent}`)
      }
    }
    return out
  })
  expect(bad).toEqual([])
  await noOverflow(page)
  await page.screenshot({ path: testInfo.outputPath(`comments-tags-${testInfo.project.name}.png`) })
})

test('C22. 电脑：Tab 到区头的「写评论」（comments-skip-to-input），回车后焦点在 comment-input', async ({ page }) => {
  test.skip(!wide(page), '右栏与跳转按钮只在 ≥1024 的布局下有')
  await openPost(page, EMPTY)
  const skip = page.getByTestId('comments-skip-to-input')
  await expect(skip).toHaveCount(1)
  // 平时只对读屏与键盘存在：未聚焦时不占位（视觉上隐藏）
  const idle = (await skip.boundingBox())!
  expect(idle.width).toBeLessThanOrEqual(1)
  // 从区头标题往后 Tab 一次：先是它（在第一条评论与输入框之前）
  await page.getByTestId('comments-title').evaluate((el) => {
    const h = el as HTMLElement
    h.tabIndex = -1
    h.focus()
  })
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  const shown = (await skip.boundingBox())!
  expect(shown.height).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Enter')
  await expect(input(page)).toBeFocused()
})

test('C22b. 电脑：热帖里 Tab 顺序在区头之后、第一条评论之前先到「写评论」', async ({ page }) => {
  test.skip(!wide(page), '右栏与跳转按钮只在 ≥1024 的布局下有')
  await openPost(page, HOT)
  await page.getByTestId('comments-title').evaluate((el) => {
    const h = el as HTMLElement
    h.tabIndex = -1
    h.focus()
  })
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('comments-skip-to-input')).toBeFocused()
  await page.keyboard.press('Tab')
  // 下一站落在第一条评论里（回复按钮等），不再是跳转按钮
  const inFirst = await page.evaluate(() => {
    const first = document.querySelector('[data-testid="comment-thread"]')
    return Boolean(first && document.activeElement && first.contains(document.activeElement))
  })
  expect(inFirst).toBe(true)
})

test('C23. 手机窄屏：从底部操作条 post-comment 打开评论输入区，按 Escape 收起后焦点回到 post-comment', async ({ page }) => {
  test.skip(wide(page), '底部操作条切输入区只在手机窄屏')
  await openPost(page, HOT)
  const commentBtn = page.getByTestId('post-comment')
  await expect(commentBtn).toBeVisible()
  await commentBtn.click()
  await expect(dock(page)).toBeVisible()
  await expect(input(page)).toBeFocused()
  await input(page).press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(page.getByTestId('post-comment')).toBeFocused()
})
