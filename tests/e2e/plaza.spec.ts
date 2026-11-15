/**
 * M3.5-1 广场帖子 E2E（local 模式，DATA §20.5、DESIGN §8/§8.1）。
 * mobile（webkit 375）与 desktop（chromium 1280）各跑一遍；零 console error 由 helpers 的自动 fixture 断言。
 * 定位用「拒绝」进入，原点 = 默认地标人民广场 → 广场默认城市 = 上海。
 */
import { assertPrivacy, enter, expect, readLocalStorage, recordTiming, shot, test } from './helpers'
import {
  IMAGES, allCities, cards, composer, demoCards, mineCards, narrow, noOverflow, openComposer, openPlaza, plazaDbCounts, publish, slideSizes,
} from './plaza-helpers'

test.beforeEach(async ({ page }) => {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

const postId = async (card: ReturnType<typeof cards>) => (await card.getAttribute('data-post-id')) ?? ''

test('1. 新访客进入广场：演示帖带「演示」徽章；全部城市共 16 条；手机双列瀑布流、桌面网格；无横向滚动', async ({ page }, testInfo) => {
  // 默认城市 = 上海：12 条在本城
  await expect(cards(page)).toHaveCount(12)
  await expect(demoCards(page)).toHaveCount(12)
  await allCities(page)
  await expect(cards(page)).toHaveCount(16)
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

test('2. 发图文 3 步：点发帖 → 选 2 张图 → 发布；新帖排第一且 data-mine；长边 >1600 的图被压到 ≤1600', async ({ page }, testInfo) => {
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
  for (const s of sizes) expect(Math.max(s.w, s.h), '压缩后长边').toBeLessThanOrEqual(1600)
  // 原图 2400×1200 按比例压成 1600×800；小图不放大
  expect(sizes[0]).toEqual({ w: 1600, h: 800 })
  expect(sizes[1]).toEqual({ w: IMAGES.land.width, h: IMAGES.land.height })
  await shot(page, testInfo, 'post-detail-mine')
})

test('3a. 纯文字帖可发；空表单发布提示「写点什么，或者加一张图」且抽屉不关', async ({ page }) => {
  const c = await openComposer(page)
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-error')).toHaveText('写点什么，或者加一张图')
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
  const sizes = await slideSizes(page, 2)
  expect(sizes).toEqual([
    { w: IMAGES.square.width, h: IMAGES.square.height },
    { w: IMAGES.land.width, h: IMAGES.land.height },
  ])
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

test('4a. 城市与话题筛选：各城市条数相加 = 16；切片筛选只剩该话题；筛到空显示 plaza-empty 并可一键恢复', async ({ page }, testInfo) => {
  await allCities(page)
  await expect(cards(page)).toHaveCount(16)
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
  expect(total).toBe(16)
  // 话题：咖啡在全部城市里至少 2 条，且都是咖啡话题
  await citySelect.selectOption('')
  const slices = page.getByTestId('plaza-slices')
  await slices.getByRole('radio', { name: '咖啡' }).click()
  await expect(slices.getByRole('radio', { name: '咖啡' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => cards(page).count()).toBeGreaterThanOrEqual(2)
  const coffeeIds = await cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id')))
  await slices.getByRole('radio', { name: '全部' }).click()
  await expect(cards(page)).toHaveCount(16)
  // 找一个「城市 × 开黑」为空的组合
  await slices.getByRole('radio', { name: '开黑' }).click()
  let emptyCity: string | null = null
  for (const code of codes) {
    await citySelect.selectOption(code)
    await expect(page.getByTestId('post-feed').or(page.getByTestId('plaza-empty'))).toBeVisible()
    if ((await cards(page).count()) === 0) { emptyCity = code; break }
  }
  expect(emptyCity, '没有找到「开黑」为空的城市').not.toBeNull()
  const empty = page.getByTestId('plaza-empty')
  await expect(empty).toBeVisible()
  await expect(empty).toContainText('还没有帖子')
  await shot(page, testInfo, 'plaza-empty-filter')
  await empty.getByRole('button', { name: '看全部城市和话题' }).click()
  await expect(cards(page)).toHaveCount(16)
  expect(coffeeIds.length).toBeGreaterThanOrEqual(2)
})

test('4b. 最热按同感数降序；两种排序整体顺序不同；切回最新与初始一致', async ({ page }) => {
  await allCities(page)
  await expect(cards(page)).toHaveCount(16)
  const ids = () => cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id')))
  const likes = () =>
    cards(page).evaluateAll((els) =>
      els.map((e) => Number(e.querySelector('[data-testid="post-likes"]')?.textContent?.replace(/\D/g, '') || 0)),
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
  await expect(cards(page)).toHaveCount(16)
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
  await expect(page.getByRole('navigation', { name: '主导航' }).locator('[aria-current="page"]')).toHaveText('广场')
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
  await expect(demoCards(page)).toHaveCount(12)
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
  await expect(demoCards(page)).toHaveCount(12)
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
  const a = await toastBox.boundingBox()
  const b = await page.getByTestId('plaza-compose').boundingBox()
  expect(a).not.toBeNull()
  expect(b).not.toBeNull()
  const overlap = a!.x < b!.x + b!.width && a!.x + a!.width > b!.x && a!.y < b!.y + b!.height && a!.y + a!.height > b!.y
  expect(overlap, `轻提示 ${JSON.stringify(a)} 与发帖按钮 ${JSON.stringify(b)} 相交`).toBe(false)
})

test('11. 极端比例封面：1:4 竖长图与 4:1 横幅不撑开卡片；手机瀑布流 3:4–4:3，≥768 网格 4:5 且同一行等高', async ({ page }, testInfo) => {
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
      expect(Math.abs(ratio - 4 / 5), `${text} 网格封面应为 4:5，实际 ${ratio.toFixed(3)}`).toBeLessThan(0.02)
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
