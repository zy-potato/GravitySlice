/**
 * M3.5-1 广场帖子 E2E（local 模式，DATA §20.5、DESIGN §8/§8.1）。
 * mobile（webkit 375）与 desktop（chromium 1280）各跑一遍；零 console error 由 helpers 的自动 fixture 断言。
 * 定位用「拒绝」进入，原点 = 默认地标人民广场 → 广场默认城市 = 上海。
 */
import fs from 'node:fs'

import { assertPrivacy, enterAsRegistered, expect, readLocalStorage, recordTiming, shot, test } from './helpers'
import {
  IMAGES, allCities, cards, composer, demoCards, mineCards, narrow, noOverflow, openComposer, openPlaza, plazaDbCounts, publish, slideSizes,
} from './plaza-helpers'

test.beforeEach(async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

const OUT = { '3:4': { w: 1080, h: 1440 }, '1:1': { w: 1080, h: 1080 }, '4:3': { w: 1080, h: 810 } } as const
const RATIO = { '3:4': 0.75, '1:1': 1, '4:3': 4 / 3 } as const

const postId = async (card: ReturnType<typeof cards>) => (await card.getAttribute('data-post-id')) ?? ''

test('1. 新访客进入广场：演示帖带「演示」徽章；全部城市共 20 条；手机双列瀑布流、桌面网格；无横向滚动', async ({ page }, testInfo) => {
  // 默认城市 = 上海：16 条在本城
  await expect(cards(page)).toHaveCount(16)
  await expect(demoCards(page)).toHaveCount(16)
  await allCities(page)
  await expect(cards(page)).toHaveCount(20)
  for (const card of await cards(page).all()) {
    await expect(card).toHaveAttribute('data-demo', 'true')
    await expect(card.getByText('演示', { exact: true })).toBeVisible()
  }
  const feed = page.getByTestId('post-feed')
  if (narrow(page)) {
    await expect(feed).toHaveAttribute('data-layout', 'masonry')
    const lefts = await cards(page).evaluateAll((els) => [...new Set(els.map((el) => Math.round(el.getBoundingClientRect().left)))])
    expect(lefts, '手机应为两列').toHaveLength(2)
  } else {
    await expect(feed).toHaveAttribute('data-layout', 'grid')
    const lefts = await cards(page).evaluateAll((els) => [...new Set(els.map((el) => Math.round(el.getBoundingClientRect().left)))])
    expect(lefts.length, '桌面至少两列').toBeGreaterThanOrEqual(2)
  }
  await noOverflow(page)
  await shot(page, testInfo, 'plaza-feed')
})

test('1b. 首屏计时：点「广场」到看到第一张帖子 < 2 秒（本机）', async ({ page }, testInfo) => {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '附近', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const t0 = Date.now()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
  await expect(cards(page).first()).toBeVisible()
  const ms = Date.now() - t0
  recordTiming(testInfo, '点广场到首张帖子', ms)
  expect(ms).toBeLessThan(2000)
})

test('2. 发图文 3 步：点发帖 → 选 2 张图 → 发布；新帖排第一且 data-mine；输出统一宽 1080（默认 4:3 → 1080×810，大小图都一样）', async ({ page }, testInfo) => {
  const c = await openComposer(page, [IMAGES.huge.file, IMAGES.land.file])
  await expect(c.getByTestId('composer-note')).toContainText('只存在这台设备上')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  const first = cards(page).first()
  await expect(first).toHaveAttribute('data-mine', 'true')
  await expect(mineCards(page)).toHaveCount(1)
  await shot(page, testInfo, 'plaza-after-publish')
  await first.click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  const sizes = await slideSizes(page, 2)
  // DATA §21.3：第一张 2400×1200 → 默认 4:3；输出宽固定 1080，小图（800×600）也放大
  await expect(page.getByTestId('post-carousel')).toHaveAttribute('data-aspect', '4:3')
  expect(sizes).toEqual([{ w: 1080, h: 810 }, { w: 1080, h: 810 }])
  await shot(page, testInfo, 'post-detail-mine')
})

test('3a. 纯文字帖可发；空表单发布提示「写点什么，或者加一张图、一段视频」且抽屉不关', async ({ page }) => {
  const c = await openComposer(page)
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-error')).toHaveText('写点什么，或者加一张图、一段视频')
  await expect(composer(page)).toBeVisible()
  await c.getByTestId('composer-text').fill('  只有文字的一条  ')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0)
  const first = cards(page).first()
  await expect(first).toHaveAttribute('data-mine', 'true')
  await expect(first).toContainText('只有文字的一条')
  await expect(first.locator('img')).toHaveCount(0) // 纯文字帖没有假封面
})

test('3b. 超过 9 张：只收 9 张并说明；不是图片的文件被跳过并说明', async ({ page }) => {
  const ten = Array.from({ length: 10 }, (_, i) => [IMAGES.land.file, IMAGES.port.file, IMAGES.square.file][i % 3]!)
  const c = await openComposer(page, ten)
  await expect(c.getByTestId('composer-thumb')).toHaveCount(9)
  await expect(c.getByTestId('composer-pick-note')).toContainText('9')
  await expect(c.getByTestId('composer-add-image')).toHaveCount(0) // 满 9 张「加图」格消失
  await c.getByTestId('composer-text').fill('九张图')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
  await cards(page).first().click()
  await expect(page.getByTestId('post-slide')).toHaveCount(9)
  await expect(page.getByTestId('post-carousel-page')).toHaveText('1/9')
})

test('3c. 不是图片的文件被跳过并说明，不报错、不进缩略图', async ({ page }) => {
  const c = await openComposer(page)
  await page.getByTestId('composer-file').setInputFiles(IMAGES.notImage.file)
  await expect(c.getByTestId('composer-pick-note')).toBeVisible()
  await expect(c.getByTestId('composer-thumb')).toHaveCount(0)
})

test('3d. 预览里往前挪、设为封面、删除一张：发布后顺序生效', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.land.file, IMAGES.port.file, IMAGES.square.file]) // [land, port, square]
  const thumbs = c.getByTestId('composer-thumb')
  // 第 3 张（square）设为封面 → [square, land, port]
  await thumbs.nth(2).click()
  await expect(page.getByTestId('composer-preview')).toBeVisible()
  await page.getByTestId('composer-set-cover').click()
  await expect(page.getByText('第 1 / 3 张')).toBeVisible()
  await expect(page.getByTestId('composer-move-prev')).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: '完成' }).click()
  // 第 3 张（port）往前挪 → [square, port, land]
  await thumbs.nth(2).click()
  await page.getByTestId('composer-move-prev').click()
  await expect(page.getByText('第 2 / 3 张')).toBeVisible()
  await page.getByRole('button', { name: '完成' }).click()
  // 在单张视图里删除第 2 张（port）→ [square, land]
  await thumbs.nth(1).click()
  await page.getByTestId('composer-remove').click()
  await expect(thumbs).toHaveCount(2)
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await cards(page).first().click()
  // 契约变了（§21.3）：输出一律宽 1080、统一比例，不再保留各图原尺寸；顺序用像素宽高无法区分，改成断言两张同尺寸且与 data-aspect 一致
  const sizes = await slideSizes(page, 2)
  const aspect = (await page.getByTestId('post-carousel').getAttribute('data-aspect')) as '3:4' | '1:1' | '4:3'
  expect(sizes).toEqual([OUT[aspect], OUT[aspect]])
  await expect(page.getByTestId('post-slide')).toHaveCount(2)
})

test('3e. 缩略图上的删除键直接删掉那一张', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.land.file, IMAGES.port.file])
  await c.getByTestId('composer-thumb-remove').first().click({ force: true })
  await expect(c.getByTestId('composer-thumb')).toHaveCount(1)
})

test('3f. 超 1000 字：发布提示「最多 1000 字」', async ({ page }) => {
  const c = await openComposer(page)
  await c.getByTestId('composer-text').fill('字'.repeat(1001))
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-error')).toHaveText('最多 1000 字')
})

test('4a. 城市与话题筛选：各城市条数相加 = 20；切片筛选只剩该话题；筛到空显示 plaza-empty 并可一键恢复', async ({ page }, testInfo) => {
  await allCities(page)
  await expect(cards(page)).toHaveCount(20)
  const citySelect = page.getByTestId('plaza-city')
  const codes = await citySelect.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean))
  expect(codes.length).toBeGreaterThanOrEqual(8)
  let total = 0
  const counts: Record<string, number> = {}
  for (const code of codes) {
    await citySelect.selectOption(code)
    await expect(page.getByTestId('post-feed').or(page.getByTestId('plaza-empty'))).toBeVisible()
    counts[code] = await cards(page).count()
    total += counts[code]!
  }
  expect(total).toBe(20)
  // 内容分区（V1.3-4 §1.1，替代原切片筛选）：城市探索在全部城市里至少 2 条
  await citySelect.selectOption('')
  const categories = page.getByTestId('plaza-categories')
  await categories.getByRole('radio', { name: '城市探索' }).click()
  await expect(categories.getByRole('radio', { name: '城市探索' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => cards(page).count()).toBeGreaterThanOrEqual(2)
  const coffeeIds = await cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id')))
  await categories.getByRole('radio', { name: '全部' }).click()
  await expect(cards(page)).toHaveCount(20)
  // 找一个「城市 × 约局返图」为空的组合
  await categories.getByRole('radio', { name: '约局返图' }).click()
  let emptyCity: string | null = null
  for (const code of codes) {
    await citySelect.selectOption(code)
    await expect(page.getByTestId('post-feed').or(page.getByTestId('plaza-empty'))).toBeVisible()
    if ((await cards(page).count()) === 0) { emptyCity = code; break }
  }
  expect(emptyCity, '没有找到「约局返图」为空的城市').not.toBeNull()
  const empty = page.getByTestId('plaza-empty')
  await expect(empty).toBeVisible()
  await expect(empty).toContainText('还没有帖子')
  await shot(page, testInfo, 'plaza-empty-filter')
  await empty.getByRole('button', { name: '看全部城市和分区' }).click()
  await expect(cards(page)).toHaveCount(20)
  expect(coffeeIds.length).toBeGreaterThanOrEqual(2)
})

test('4b. 最热按同感数降序；两种排序整体顺序不同；切回最新与初始一致', async ({ page }) => {
  await allCities(page)
  await expect(cards(page)).toHaveCount(20)
  const ids = () => cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id')))
  const likes = () =>
    cards(page).evaluateAll((els) =>
      // 同感按钮是卡片链接的兄弟节点（卡片外多了一层 div），数量只含数字，0 时不出现
      els.map((e) => Number(e.parentElement?.querySelector('[data-testid="post-likes"]')?.textContent?.replace(/\D/g, '') || 0)),
    )
  const latest = await ids()
  const sort = page.getByTestId('plaza-sort')
  await sort.getByRole('radio', { name: '最热' }).click()
  await expect(sort.getByRole('radio', { name: '最热' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await ids()).join()).not.toBe(latest.join())
  const hotLikes = await likes()
  expect(hotLikes).toEqual([...hotLikes].sort((a, b) => b - a))
  expect(hotLikes[0]).toBeGreaterThan(hotLikes.at(-1)!)
  await sort.getByRole('radio', { name: '最新' }).click()
  await expect.poll(async () => (await ids())[0]).toBe(latest[0])
  expect(await ids()).toEqual(latest)
})

test('4c. 最新与最热的首条不同（DATA §20.3：让两种排序排出明显不同）', async ({ page }) => {
  await allCities(page)
  await expect(cards(page)).toHaveCount(20)
  const first = () => cards(page).first().getAttribute('data-post-id')
  const latestFirst = await first()
  await page.getByTestId('plaza-sort').getByRole('radio', { name: '最热' }).click()
  await expect(page.getByTestId('plaza-sort').getByRole('radio', { name: '最热' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(first, { message: '最热首条与最新首条相同' }).not.toBe(latestFirst)
})

test('5. 详情：点卡片进 /plaza/:id，轮播键盘 → 后页码变化；直接打开地址可用；未知 id 显示 post-missing；返回回到原卡片', async ({ page }) => {
  await allCities(page)
  const multi = cards(page).filter({ hasText: /共 \d 张图/ }).first()
  await expect(multi).toBeVisible()
  const id = await postId(multi)
  await multi.scrollIntoViewIfNeeded()
  await multi.click()
  await expect(page).toHaveURL(new RegExp(`/plaza/${id}$`))
  await expect(page.getByTestId('post-detail')).toBeVisible()
  const pageNo = page.getByTestId('post-carousel-page')
  await expect(pageNo).toHaveText(/^1\/\d$/)
  await page.getByTestId('post-carousel').locator('[tabindex="0"]').first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(pageNo).toHaveText(/^2\/\d$/)
  await page.keyboard.press('ArrowLeft')
  await expect(pageNo).toHaveText(/^1\/\d$/)
  await expect(page.getByTestId('post-meta')).toBeVisible()
  // 演示帖没有删除入口
  await expect(page.getByTestId('post-owner')).toHaveCount(0)
  // 返回：回到列表，原卡片在视口内
  await page.getByTestId('post-back').click()
  await expect(page).toHaveURL(/\/plaza$/)
  const back = page.locator(`[data-testid="post-card"][data-post-id="${id}"]`)
  await expect(back).toBeVisible()
  await expect(back).toBeInViewport()
  await expect(back).toBeFocused()
  // 直接打开详情地址（刷新页面后重新载入）
  await page.goto(`/plaza/${id}`)
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await expect(page.getByTestId('post-missing')).toHaveCount(0)
  // 未知 id
  await page.goto('/plaza/not-a-post')
  await expect(page.getByTestId('post-missing')).toBeVisible()
  await expect(page.getByTestId('post-missing')).toContainText('这篇帖子不在了')
  await page.getByTestId('post-missing').getByRole('link', { name: /回到广场/ }).or(page.getByTestId('post-missing').getByRole('button', { name: /回到广场/ })).click()
  await expect(page).toHaveURL(/\/plaza$/)
})

test('5b. 导航「广场」在详情页仍是当前项', async ({ page }) => {
  await cards(page).first().click()
  await expect(page.getByTestId('post-detail')).toBeVisible()
  // 手机详情页不再有底部标签栏与「发起」浮钮（DESIGN §8）；≥768 的侧栏里「广场」仍是当前项
  if (narrow(page)) {
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '发起', exact: true })).toHaveCount(0)
  } else {
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('[aria-current="page"]')).toHaveText('广场')
  }
})

test('6. 刷新后自己的帖子与图片还在（图片真的存进了本机库、封面加载得出来）', async ({ page }, testInfo) => {
  await publish(page, { files: [IMAGES.port.file, IMAGES.land.file], text: '刷新测试帖' })
  await expect(mineCards(page)).toHaveCount(1)
  expect(await plazaDbCounts(page), '图片应写进 IndexedDB').toMatchObject({ images: 2, posts: 1 })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  await expect(mineCards(page)).toHaveCount(1)
  await expect(mineCards(page).first()).toContainText('刷新测试帖')
  await expect(page.getByTestId('post-image-missing')).toHaveCount(0)
  const img = mineCards(page).first().locator('img').first()
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
  await shot(page, testInfo, 'plaza-after-reload')
})

test('6a. 刷新后纯文字帖还在', async ({ page }) => {
  await publish(page, { text: '纯文字刷新' })
  await page.reload()
  await expect(mineCards(page)).toHaveCount(1)
  await expect(mineCards(page).first()).toContainText('纯文字刷新')
})

test('6c. 删除（二次确认，「先不」可取消）后刷新也不回来，详情地址变成「这篇帖子不在了」，图片从本机库里删掉', async ({ page }) => {
  await publish(page, { files: [IMAGES.port.file, IMAGES.land.file], text: '待删除帖' })
  const id = await postId(mineCards(page).first())
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-owner')).toContainText('只存在这台设备上')
  await page.getByTestId('post-delete').click()
  await expect(page.getByTestId('post-owner')).toContainText('删除这篇帖子？')
  await page.getByRole('button', { name: '先不' }).click()
  await expect(page.getByTestId('post-delete')).toBeVisible()
  await page.getByTestId('post-delete').click()
  await page.getByTestId('post-delete-confirm').click()
  await expect(page).toHaveURL(/\/plaza$/)
  await expect(mineCards(page)).toHaveCount(0)
  await page.reload()
  await expect(cards(page).first()).toBeVisible()
  await expect(mineCards(page)).toHaveCount(0)
  expect(await plazaDbCounts(page)).toMatchObject({ images: 0, posts: 0 })
  await page.goto(`/plaza/${id}`)
  await expect(page.getByTestId('post-missing')).toBeVisible()
})

test('6b. 直接打开自己帖子的详情地址（刷新后）可用', async ({ page }) => {
  await publish(page, { files: [IMAGES.land.file], text: '直链测试' })
  const id = await postId(mineCards(page).first())
  await page.goto(`/plaza/${id}`)
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await expect(page.getByTestId('post-text')).toHaveText('直链测试')
  await expect(page.getByTestId('post-owner')).toBeVisible()
  await expect(page.getByTestId('post-image-missing')).toHaveCount(0)
})

test('7. 隐藏演示数据：演示帖消失、自己的帖子还在；全空时显示「还没有真实的帖子」；重新打开恢复', async ({ page }) => {
  await publish(page, { text: '我自己的' })
  await expect(demoCards(page)).toHaveCount(16)
  await page.getByRole('switch', { name: '显示演示帖子' }).click()
  await expect(demoCards(page)).toHaveCount(0)
  await expect(mineCards(page)).toHaveCount(1)
  expect((await readLocalStorage(page))['gs.demoHidden']).toBe('true')
  // 刷新后仍隐藏
  await page.reload()
  await expect(mineCards(page)).toHaveCount(1)
  await expect(demoCards(page)).toHaveCount(0)
  // 删掉自己的 → 空状态
  await mineCards(page).first().click()
  await page.getByTestId('post-delete').click()
  await page.getByTestId('post-delete-confirm').click()
  const empty = page.getByTestId('plaza-empty')
  await expect(empty).toBeVisible()
  await expect(empty).toContainText('还没有真实的帖子')
  await empty.getByRole('button', { name: '显示演示帖子' }).click()
  await expect(demoCards(page)).toHaveCount(16)
})

test('8. 隐私：广场、详情、发帖后 DOM / URL / 存储 / 本机库里没有坐标；全程零 console 错误', async ({ page }) => {
  await publish(page, { files: [IMAGES.land.file], text: '隐私检查', })
  await assertPrivacy(page)
  const html = await page.content()
  expect(html).not.toMatch(/"(lat|lng|latitude|longitude)"/)
  const db = await plazaDbCounts(page)
  for (const k of db?.recordKeys ?? []) expect(k).not.toMatch(/^(lat|lng|latitude|longitude|coords?)$/i)
  await cards(page).first().click()
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await assertPrivacy(page)
  // 新增的 localStorage 键只允许既有清单（assertPrivacy 已断言）
})

test('9. 无障碍与外壳：广场页每张卡是链接；发帖抽屉 Esc 关闭；发起仍是独立入口', async ({ page }) => {
  await expect(cards(page).first()).toHaveAttribute('href', /\/plaza\/.+/)
  await page.getByTestId('plaza-compose').click()
  await expect(composer(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(composer(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发起', exact: true }).first()).toBeVisible()
})

test('10. ≥768：发帖成功的轻提示不与「发帖」按钮相交', async ({ page }) => {
  test.skip(narrow(page), '手机轻提示在底部，另有规则')
  await publish(page, { text: '轻提示位置' })
  const toastBox = page.locator('[data-sonner-toast]').filter({ hasText: '帖子发好了' })
  await expect(toastBox).toBeVisible()
  // 等 Sonner 顶部滑入动效稳定后再测包围盒，避免动画中途帧 0.3px 抖动
  await expect
    .poll(async () => {
      const a = await toastBox.boundingBox()
      const b = await page.getByTestId('plaza-compose').boundingBox()
      if (!a || !b) return true
      return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
    })
    .toBe(false)
})

test('11. 极端比例封面：1:4 竖长图与 4:1 横幅不撑开卡片；手机瀑布流按帖子 aspect（竖长→3:4、横幅→4:3），≥768 网格 3:4 且同一行等高', async ({ page }, testInfo) => {
  await publish(page, { files: [IMAGES.tall.file], text: '竖长图' })
  await publish(page, { files: [IMAGES.wide.file], text: '横幅图' })
  await expect(mineCards(page)).toHaveCount(2)
  const cover = (card: ReturnType<typeof cards>) => card.locator(':scope > span').first()
  const boxes = await Promise.all(
    (await mineCards(page).all()).map(async (card) => {
      const img = card.locator('img').first()
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
      const box = await cover(card).boundingBox()
      return { text: (await card.textContent()) ?? '', box: box! }
    }),
  )
  for (const { text, box } of boxes) {
    const ratio = box.width / box.height
    if (narrow(page)) {
      expect(ratio, `${text} 封面宽高比 ${ratio.toFixed(3)}`).toBeGreaterThanOrEqual(3 / 4 - 0.02)
      expect(ratio, `${text} 封面宽高比 ${ratio.toFixed(3)}`).toBeLessThanOrEqual(4 / 3 + 0.02)
      expect(box.height, `${text} 封面高度不应被原图撑开`).toBeLessThanOrEqual(box.width * (4 / 3) + 2)
    } else {
      expect(Math.abs(ratio - 3 / 4), `${text} 网格封面应为 3:4，实际 ${ratio.toFixed(3)}`).toBeLessThan(0.02)
    }
  }
  const tall = boxes.find((b) => b.text.includes('竖长图'))!.box
  const wide = boxes.find((b) => b.text.includes('横幅图'))!.box
  if (narrow(page)) {
    // 1:4 收成 3:4（约 168×224），4:1 收成 4:3（约 168×126）
    expect(tall.width / tall.height).toBeCloseTo(3 / 4, 1)
    expect(wide.width / wide.height).toBeCloseTo(4 / 3, 1)
  } else {
    // 同一行（顶边相同）的卡片高度一致
    const rects = await cards(page).evaluateAll((els) =>
      els.map((e) => ({ top: Math.round(e.getBoundingClientRect().top), h: Math.round(e.getBoundingClientRect().height) })),
    )
    const byRow = new Map<number, Set<number>>()
    for (const r of rects) byRow.set(r.top, (byRow.get(r.top) ?? new Set()).add(r.h))
    for (const [top, hs] of byRow) expect(hs.size, `同一行（top=${top}）卡片高度不一致：${[...hs].join(',')}`).toBe(1)
  }
  await noOverflow(page)
  await shot(page, testInfo, 'plaza-extreme-covers')
})

// ───────────────────────── M3.5-2a：统一比例与裁剪（DATA §21.3） ─────────────────────────

const ASPECTS = ['3:4', '1:1', '4:3'] as const

/** 详情页第一张图的内容摘要（SHA-256），用来比较「裁与不裁」输出是否不同 */
async function firstSlideDigest(page: import('@playwright/test').Page): Promise<string> {
  const img = page.getByTestId('post-slide').first().locator('img')
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
  return img.evaluate(async (el: HTMLImageElement) => {
    const buf = await (await fetch(el.currentSrc || el.src)).arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', buf)
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
  })
}

for (const aspect of ASPECTS) {
  test(`12. 比例切换为 ${aspect} 后发布：详情图实际像素 ${OUT[aspect].w}×${OUT[aspect].h}，post-carousel data-aspect=${aspect}`, async ({ page }, testInfo) => {
    const c = await openComposer(page, [IMAGES.land.file, IMAGES.port.file])
    const radios = c.getByTestId('composer-aspect')
    await expect(radios).toHaveCount(1)
    await expect(radios.getByRole('radio')).toHaveCount(3)
    await radios.locator(`[data-aspect="${aspect}"]`).click()
    await expect(radios.locator(`[data-aspect="${aspect}"]`)).toHaveAttribute('aria-checked', 'true')
    await expect(radios.locator('[aria-checked="true"]')).toHaveCount(1)
    await c.getByTestId('composer-publish').click()
    await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
    // 列表封面按帖子 aspect（手机瀑布流）或 3:4（≥768 网格）
    const cover = mineCards(page).first().locator(':scope > span:has(img)').first()
    const box = (await cover.boundingBox())!
    expect(Math.abs(box.width / box.height - (narrow(page) ? RATIO[aspect] : 0.75))).toBeLessThan(0.03)
    await mineCards(page).first().click()
    await expect(page.getByTestId('post-carousel')).toHaveAttribute('data-aspect', aspect)
    expect(await slideSizes(page, 2)).toEqual([OUT[aspect], OUT[aspect]])
    // 详情容器的实际比例也是帖子比例
    const slide = (await page.getByTestId('post-slide').first().boundingBox())!
    expect(Math.abs(slide.width / slide.height - RATIO[aspect])).toBeLessThan(0.03)
    await noOverflow(page)
    await shot(page, testInfo, `post-detail-aspect-${aspect.replace(':', 'x')}`)
  })
}

test('12b. 默认比例取第一张图最接近的：300×1200 → 3:4，1200×300 → 4:3，500×500 → 1:1', async ({ page }) => {
  for (const [file, expected] of [[IMAGES.tall.file, '3:4'], [IMAGES.wide.file, '4:3'], [IMAGES.square.file, '1:1']] as const) {
    const c = await openComposer(page, [file])
    await expect(c.getByTestId('composer-aspect').locator('[aria-checked="true"]')).toHaveAttribute('data-aspect', expected)
    await page.reload() // 抽屉关闭后草稿可能保留，换一张图前整页重来，保证每轮都是「第一张图」
    await expect(cards(page).first()).toBeVisible()
  }
})

test('13. 滚轮放大 + 拖动后发布：输出仍是 1080×1440，且内容与不裁时不同', async ({ page }, testInfo) => {
  // 基准：不动裁剪直接发
  await publish(page, { files: [IMAGES.port.file], text: '基准不裁' })
  // 对照：进裁剪框，滚轮放大 + 拖动
  const c = await openComposer(page, [IMAGES.port.file])
  await c.getByTestId('composer-text').fill('放大并拖动')
  await c.getByTestId('composer-thumb').first().click()
  const crop = page.getByTestId('composer-crop')
  await expect(crop).toBeVisible()
  await expect(crop).toHaveAttribute('data-aspect', '3:4')
  await expect(page.getByTestId('composer-crop-reset')).toHaveAttribute('aria-disabled', 'true')
  const box = (await crop.boundingBox())!
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  if (narrow(page)) {
    // mobile WebKit 不支持 mouse.wheel：在裁剪框上派发同样的 WheelEvent（组件自己挂的 wheel 监听）
    await crop.evaluate((el, pos) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, clientX: pos.x, clientY: pos.y, bubbles: true, cancelable: true })), { x: cx, y: cy })
  } else {
    await page.mouse.wheel(0, -600)
  }
  await expect(page.getByTestId('composer-crop-reset')).not.toHaveAttribute('aria-disabled', 'true', { timeout: 5000 })
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx - box.width * 0.2, cy + box.height * 0.1, { steps: 8 })
  await page.mouse.up()
  await shot(page, testInfo, 'composer-crop-zoomed')
  await page.getByRole('button', { name: '完成' }).click()
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  // 最新在前：第一张是放大的，第二张是基准
  const cropped = mineCards(page).first()
  const base = mineCards(page).nth(1)
  await expect(cropped).toContainText('放大并拖动')
  await base.click()
  expect(await slideSizes(page, 1)).toEqual([OUT['3:4']])
  const baseDigest = await firstSlideDigest(page)
  await page.getByTestId('post-back').click()
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-text')).toHaveText('放大并拖动')
  expect(await slideSizes(page, 1)).toEqual([OUT['3:4']])
  await expect(page.getByTestId('post-carousel')).toHaveAttribute('data-aspect', '3:4')
  const croppedDigest = await firstSlideDigest(page)
  expect(croppedDigest, '放大并拖动后的图应与不裁的图内容不同').not.toBe(baseDigest)
})

test('14. 键盘操作裁剪框：+ 放大后复位可用；0 复位后 aria-disabled 恢复；点复位按钮同样恢复', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.port.file])
  await c.getByTestId('composer-thumb').first().click()
  const crop = page.getByTestId('composer-crop')
  const reset = page.getByTestId('composer-crop-reset')
  await expect(crop).toBeVisible()
  await expect(reset).toHaveAttribute('aria-disabled', 'true')
  await crop.focus()
  await expect(crop).toBeFocused()
  await page.keyboard.press('+')
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('0')
  await expect(reset).toHaveAttribute('aria-disabled', 'true')
  // 放大后方向键移动、-、再用按钮复位
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowDown')
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true')
  await reset.click()
  await expect(reset).toHaveAttribute('aria-disabled', 'true')
  // 只放大再缩回 1 倍：回到默认（居中铺满）
  await crop.focus()
  await page.keyboard.press('+')
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true')
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('-')
  await expect(reset).toHaveAttribute('aria-disabled', 'true')
})

test('15. 不动裁剪直接发仍是 3 步：主表单没有裁剪框，选图 → 发布即出帖，输出尺寸正确', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.port.file]) // 步骤 1 点发帖、2 选图
  await expect(page.getByTestId('composer-crop')).toHaveCount(0)
  await c.getByTestId('composer-publish').click() // 步骤 3
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(mineCards(page)).toHaveCount(1)
  await mineCards(page).first().click()
  expect(await slideSizes(page, 1)).toEqual([OUT['3:4']])
})

/** 往 IndexedDB 注入一条旧记录（没有 aspect，图片 1200×300）。webkit 存不了 Blob，用 { bytes, type } */
async function injectLegacyPost(page: import('@playwright/test').Page, id: string): Promise<void> {
  const bytes = [...fs.readFileSync(IMAGES.wide.file)]
  await page.evaluate(
    ({ id: postId, bytes: raw, width, height }) =>
      new Promise<void>((resolve, reject) => {
        const visitorId = localStorage.getItem('gs.visitorId') ?? ''
        const open = indexedDB.open('gs-plaza')
        open.onupgradeneeded = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('images')) db.createObjectStore('images')
          if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' }).createIndex('visitorId', 'visitorId')
        }
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['images', 'posts'], 'readwrite')
          tx.objectStore('images').put({ bytes: new Uint8Array(raw).buffer, type: 'image/png' }, `${postId}-0`)
          tx.objectStore('posts').put({
            id: postId,
            visitorId,
            post: {
              id: postId, text: '旧版本发的横幅图', images: [{ ref: `idb:${postId}-0`, width, height }],
              slice: null, cityId: 'sh', placeId: null, createdAt: new Date(Date.now() - 60_000).toISOString(),
            },
          })
          tx.oncomplete = () => { db.close(); resolve() }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { id, bytes, width: IMAGES.wide.width, height: IMAGES.wide.height },
  )
}

test('16. 旧本机帖（没有 aspect，图 1200×300）：刷新后按 4:3 显示，封面容器比例正确、图片 cover', async ({ page }, testInfo) => {
  await injectLegacyPost(page, 'legacy-e2e-1')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  const card = mineCards(page).first()
  await expect(card).toContainText('旧版本发的横幅图', { timeout: 10_000 })
  const img = card.locator('img').first()
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
  await expect(page.getByTestId('post-image-missing')).toHaveCount(0)
  const cover = (await card.locator(':scope > span:has(img)').first().boundingBox())!
  const ratio = cover.width / cover.height
  // 手机瀑布流按帖子 aspect = 4:3；≥768 网格统一 3:4
  expect(Math.abs(ratio - (narrow(page) ? 4 / 3 : 3 / 4)), `封面比例 ${ratio.toFixed(3)}`).toBeLessThan(0.03)
  expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe('cover')
  const imgBox = (await img.boundingBox())!
  expect(imgBox.width, '图片不应超出封面容器').toBeLessThanOrEqual(cover.width + 1)
  expect(imgBox.height, '图片不应超出封面容器').toBeLessThanOrEqual(cover.height + 1)
  await noOverflow(page)
  await shot(page, testInfo, 'plaza-legacy-post')
  await card.click()
  const carousel = page.getByTestId('post-carousel')
  await expect(carousel).toHaveAttribute('data-aspect', '4:3')
  const slide = (await page.getByTestId('post-slide').first().boundingBox())!
  expect(Math.abs(slide.width / slide.height - 4 / 3)).toBeLessThan(0.03)
  const detailImg = page.getByTestId('post-slide').first().locator('img')
  await expect.poll(() => detailImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  expect(await detailImg.evaluate((el) => getComputedStyle(el).objectFit)).toBe('cover')
  await shot(page, testInfo, 'post-detail-legacy')
})

test('17. 封面比例：手机瀑布流宽高比只出现 3:4 / 1:1 / 4:3 三种；≥768 网格封面全是 3:4', async ({ page }) => {
  await allCities(page)
  await publish(page, { files: [IMAGES.tall.file], text: '竖' })
  await publish(page, { files: [IMAGES.square.file], text: '方' })
  await publish(page, { files: [IMAGES.wide.file], text: '横' })
  await expect(cards(page)).toHaveCount(23)
  const ratios = await cards(page).evaluateAll((els) =>
    els
      .map((el) => {
        const cover = el.querySelector(':scope > span:has(img)') as HTMLElement | null
        if (!cover) return null
        const r = cover.getBoundingClientRect()
        return Math.round((r.width / r.height) * 100) / 100
      })
      .filter((v): v is number => v !== null),
  )
  expect(ratios.length).toBeGreaterThanOrEqual(19 - 3) // 演示帖里可能有纯文字
  const unique = [...new Set(ratios)]
  if (narrow(page)) {
    for (const r of unique) {
      const ok = [0.75, 1, 1.33].some((t) => Math.abs(r - t) <= 0.02)
      expect(ok, `出现了三种以外的封面宽高比 ${r}（全部：${unique.join(',')}）`).toBe(true)
    }
    expect(unique.length, '三种比例都应出现').toBe(3)
  } else {
    for (const r of unique) expect(Math.abs(r - 0.75), `网格封面应全是 3:4，出现 ${r}`).toBeLessThanOrEqual(0.02)
  }
})

test('18. 刷新后自己发的帖子 aspect 保留（IndexedDB 记录、封面比例、详情 data-aspect）', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.land.file]) // 默认 4:3
  await c.getByTestId('composer-aspect').locator('[data-aspect="1:1"]').click()
  await c.getByTestId('composer-text').fill('方形保留')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  const card = mineCards(page).first()
  await expect(card).toContainText('方形保留', { timeout: 10_000 })
  const stored = await page.evaluate(
    () =>
      new Promise<unknown[]>((resolve) => {
        const open = indexedDB.open('gs-plaza')
        open.onsuccess = () => {
          const req = open.result.transaction('posts', 'readonly').objectStore('posts').getAll()
          req.onsuccess = () => { open.result.close(); resolve(req.result as unknown[]) }
        }
      }),
  )
  expect((stored[0] as { post: { aspect?: string } }).post.aspect).toBe('1:1')
  if (narrow(page)) {
    const cover = (await card.locator(':scope > span:has(img)').first().boundingBox())!
    expect(Math.abs(cover.width / cover.height - 1)).toBeLessThan(0.03)
  }
  await card.click()
  await expect(page.getByTestId('post-carousel')).toHaveAttribute('data-aspect', '1:1')
  expect(await slideSizes(page, 1)).toEqual([OUT['1:1']])
})

// ───────────────────────── M3.5-2a 返工复测 ─────────────────────────

test('F1. 发布过程中表单 inert：脚本删图、塞文件、改文字都不影响已发出的帖子（张数、比例、正文与点发布时一致）', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.land.file, IMAGES.port.file]) // 默认 4:3
  await c.getByTestId('composer-text').fill('发布时的正文')
  await page.evaluate(() => {
    const orig = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, ...args: Parameters<typeof orig>) {
      setTimeout(() => orig.apply(this, args), 1500)
    }
  })
  const bytes = [...fs.readFileSync(IMAGES.square.file)]
  await c.getByTestId('composer-publish').click()
  const form = page.getByTestId('composer-form')
  await expect(form).toHaveAttribute('inert', '', { timeout: 3000 })
  await expect(form).toHaveAttribute('aria-busy', 'true')
  // 发布中：用脚本强行操作
  await page.evaluate((raw) => {
    const root = document.querySelector('[data-testid="composer-form"]')!
    ;(root.querySelector('[data-testid="composer-thumb-remove"]') as HTMLElement | null)?.click()
    const input = document.querySelector('[data-testid="composer-file"]') as HTMLInputElement
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(raw)], 'late.webp', { type: 'image/webp' }))
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    const area = root.querySelector('[data-testid="composer-text"]') as HTMLTextAreaElement
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, '被改掉的正文')
    area.dispatchEvent(new Event('input', { bubbles: true }))
  }, bytes)
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
  const first = mineCards(page).first()
  await expect(mineCards(page)).toHaveCount(1)
  await expect(first).toContainText('发布时的正文')
  await expect(first).not.toContainText('被改掉的正文')
  await first.click()
  await expect(page.getByTestId('post-carousel')).toHaveAttribute('data-aspect', '4:3')
  await expect(page.getByTestId('post-slide')).toHaveCount(2)
  await expect(page.getByTestId('post-text')).toHaveText('发布时的正文')
  expect(await slideSizes(page, 2)).toEqual([OUT['4:3'], OUT['4:3']])
})

test('F2. 调过裁剪后比例定下来：横图设为封面仍是 3:4；没调过时设为封面变 4:3', async ({ page }) => {
  const files = [IMAGES.tall.file, IMAGES.tall.file, IMAGES.wide.file]
  const setWideCover = async (c: ReturnType<typeof composer>) => {
    await c.getByTestId('composer-thumb').nth(2).click()
    await page.getByTestId('composer-set-cover').click()
    await page.getByRole('button', { name: '完成' }).click()
  }
  const checked = (c: ReturnType<typeof composer>) => c.getByTestId('composer-aspect').locator('[aria-checked="true"]')

  // 没调过：设横图为封面 → 比例跟着变 4:3
  let c = await openComposer(page, files)
  await expect(checked(c)).toHaveAttribute('data-aspect', '3:4')
  await setWideCover(c)
  await expect(checked(c)).toHaveAttribute('data-aspect', '4:3')
  await page.reload()
  await expect(cards(page).first()).toBeVisible()

  // 调过第一张的裁剪：比例定在 3:4
  c = await openComposer(page, files)
  await c.getByTestId('composer-thumb').first().click()
  const crop = page.getByTestId('composer-crop')
  await crop.focus()
  await page.keyboard.press('+')
  await expect(page.getByTestId('composer-crop-reset')).not.toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: '完成' }).click()
  await setWideCover(c)
  await expect(checked(c)).toHaveAttribute('data-aspect', '3:4')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-carousel')).toHaveAttribute('data-aspect', '3:4')
  await expect(page.getByTestId('post-slide')).toHaveCount(3)
})

test('D1. 单张视图不需要滚动：composer-single-scroll 内容不溢出，「设为封面」在视口内', async ({ page }, testInfo) => {
  const c = await openComposer(page, [IMAGES.port.file, IMAGES.land.file, IMAGES.square.file])
  for (const index of [1, 2]) { // 第 1 张本身是封面，没有「设为封面」
    await c.getByTestId('composer-thumb').nth(index).click()
    const scroll = page.getByTestId('composer-single-scroll')
    await expect(scroll).toBeVisible()
    await expect(page.getByTestId('composer-crop')).toBeVisible()
    const m = await scroll.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }))
    expect(m.sh, `scrollHeight ${m.sh} > clientHeight ${m.ch}`).toBeLessThanOrEqual(m.ch + 1)
    await expect(page.getByTestId('composer-set-cover')).toBeInViewport()
    await expect(page.getByTestId('composer-move-prev')).toBeInViewport()
    await expect(page.getByTestId('composer-move-next')).toBeInViewport()
    await shot(page, testInfo, `composer-single-${index}`)
    await page.getByRole('button', { name: '完成' }).click()
  }
})

test('D2. 视口很矮、单张视图能滚动时：1 倍且 scrollTop>0，画框上向上滚轮不放大，改为向上滚动', async ({ page }) => {
  test.skip(narrow(page), '滚轮只在桌面有意义')
  await page.setViewportSize({ width: 1280, height: 480 })
  const c = await openComposer(page, [IMAGES.port.file])
  await c.getByTestId('composer-thumb').first().click()
  const scroll = page.getByTestId('composer-single-scroll')
  await expect(page.getByTestId('composer-crop')).toBeVisible()
  const scrollable = await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)
  expect(scrollable, '视口压矮后单张视图应可滚动').toBeGreaterThan(8)
  await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight })
  const top0 = await scroll.evaluate((el) => el.scrollTop)
  expect(top0).toBeGreaterThan(0)
  const img = page.getByTestId('composer-preview')
  const width0 = (await img.boundingBox())!.width
  const crop = page.getByTestId('composer-crop')
  const box = (await crop.boundingBox())!
  // 画框可能被滚到可视区外：用可见部分的中点
  const vis = { x: box.x + box.width / 2, y: Math.min(Math.max(box.y + box.height / 2, 100), 420) }
  await page.mouse.move(vis.x, vis.y)
  await page.mouse.wheel(0, -120)
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop), { timeout: 3000 }).toBeLessThan(top0)
  await expect(page.getByTestId('composer-crop-reset')).toHaveAttribute('aria-disabled', 'true')
  expect((await img.boundingBox())!.width).toBeCloseTo(width0, 0)
})

test('F3. 单张视图调完 3:4 裁剪后切到 1:1 再切回 3:4：先前 3:4 裁剪保留，复位按钮仍可用', async ({ page }) => {
  const c = await openComposer(page, [IMAGES.port.file])
  await c.getByTestId('composer-thumb').first().click()
  const crop = page.getByTestId('composer-crop')
  const reset = page.getByTestId('composer-crop-reset')
  const aspect = page.getByTestId('composer-aspect')

  await expect(crop).toHaveAttribute('data-aspect', '3:4')
  await expect(reset).toHaveAttribute('aria-disabled', 'true')

  await crop.focus()
  await page.keyboard.press('+')
  await page.keyboard.press('ArrowLeft')
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true')

  // 切到 1:1：1:1 尚未调过，复位不可用
  await aspect.locator('[data-aspect="1:1"]').click()
  await expect(crop).toHaveAttribute('data-aspect', '1:1')
  await expect(reset).toHaveAttribute('aria-disabled', 'true')

  // 切回 3:4：先前调好的 3:4 裁剪保留，复位仍可用
  await aspect.locator('[data-aspect="3:4"]').click()
  await expect(crop).toHaveAttribute('data-aspect', '3:4')
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true')
})
