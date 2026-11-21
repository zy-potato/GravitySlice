/**
 * M3.5-4b 广场帖子与图片 E2E（site 模式 + 本地假后端，DATA §29）：
 * - 两个独立访客互通图文帖与同感；图片经 POST /api/post-images 分块入库、GET /api/post-images/:id 加载，删帖连带删图（404）
 * - site 模式无视频入口、无 plaza-local-note、本机 IndexedDB 不保存站点帖、站点帖评论区收起为「评论稍后开放」
 * - 上传失败重试不重传已成功的图；空间满（503）不标第 1 张描边并按有无文字切按钮；带位置信息（400）去掉这张继续发
 * - 发帖地点搜索（假高德）：显示住处提醒、只发名字与城市、不含坐标
 */
import { cards, composer, demoCards, IMAGES, openComposer, openPlaza, plazaDbCounts, publish } from '../plaza-helpers'
import {
  assertPrivacy,
  BROWSER_NETWORK_NOISE,
  enterAndWait,
  expect,
  newVisitorContext,
  recordApi,
  test,
  uniqueNote,
} from './site-helpers'

test.beforeEach(async ({ page }) => {
  await page.context().grantPermissions([])
  await enterAndWait(page)
})

test('广场无本机说明、有演示帖；site 模式发帖无视频入口、有地点搜索入口', async ({ page }) => {
  await openPlaza(page)
  await expect(page.getByTestId('plaza-local-note')).toHaveCount(0)
  await expect(page.getByTestId('plaza-intro')).toBeVisible()
  await expect(demoCards(page).first()).toBeVisible()

  const c = await openComposer(page)
  await expect(c.getByTestId('composer-add-video')).toHaveCount(0)
  await expect(c.getByTestId('composer-add-image')).toBeVisible()
  await expect(c.getByTestId('composer-place-search')).toBeVisible()
})

test('双访客互通图文帖与同感；不写本机库、评论收起、删帖连带删图、隐私通过', async ({ browser, page }, testInfo) => {
  const text = uniqueNote(testInfo, '站点双人图文')
  await openPlaza(page)
  const api = recordApi(page)

  await publish(page, { files: [IMAGES.land.file, IMAGES.port.file], text })

  // A 自己立刻看到帖子与图片，且走的是站点接口、不落本机 IndexedDB
  const myCard = cards(page).filter({ hasText: text }).first()
  await expect(myCard).toBeVisible({ timeout: 10_000 })
  const postId = await myCard.getAttribute('data-post-id')
  expect(postId).toBeTruthy()
  const img = myCard.locator('img').first()
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
  const imgSrc = await img.getAttribute('src')
  expect(imgSrc).toMatch(/\/api\/post-images\/[0-9a-f-]{36}$/)

  expect(api.filter((l) => l.method === 'POST' && /\/api\/post-images$/.test(new URL(l.url).pathname))).toHaveLength(2)
  expect(api.filter((l) => l.method === 'POST' && /\/api\/posts$/.test(new URL(l.url).pathname))).toHaveLength(1)
  expect(await plazaDbCounts(page)).toMatchObject({ images: 0, posts: 0 })

  // B 独立上下文进入广场：能看到 A 的图文帖、点同感
  const ctxB = await newVisitorContext(browser, testInfo)
  const pageB = await ctxB.newPage()
  await ctxB.grantPermissions([])
  try {
    await enterAndWait(pageB)
    await openPlaza(pageB)
    const cardB = cards(pageB).filter({ hasText: text }).first()
    await expect(cardB).toBeVisible({ timeout: 10_000 })
    const imgB = cardB.locator('img').first()
    await expect.poll(() => imgB.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)

    // B 点卡片上的同感（CardLikeButton 在卡片外层 wrapper 里，是 Link 的兄弟节点）
    const likeBtnB = cardB.locator('xpath=..').getByTestId('post-card-like')
    await likeBtnB.click()
    await expect(likeBtnB).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 })
    await expect(likeBtnB.getByTestId('post-likes')).toHaveText('1')

    // A 刷新后看到同感数 = 1，进详情看到「评论稍后开放」且隐私通过
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible({ timeout: 10_000 })
    const cardAAfter = cards(page).filter({ hasText: text }).first()
    await expect(cardAAfter).toBeVisible({ timeout: 10_000 })
    await expect(cardAAfter.locator('xpath=..').getByTestId('post-card-like').getByTestId('post-likes')).toHaveText('1')

    await cardAAfter.click()
    await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('post-text')).toHaveText(text)
    await expect(page.getByTestId('comments-closed')).toHaveText('评论稍后开放')
    await assertPrivacy(page)

    // A 删帖 → B 刷新后帖子消失，且原图片地址 404
    await page.getByTestId('post-delete').click()
    await page.getByTestId('post-delete-confirm').click()
    await expect(page).toHaveURL(/\/plaza$/)

    await pageB.reload()
    await expect(cards(pageB).first()).toBeVisible({ timeout: 10_000 })
    await expect(cards(pageB).filter({ hasText: text })).toHaveCount(0)

    const imgRes = await pageB.request.get(imgSrc!)
    expect(imgRes.status()).toBe(404)
  } finally {
    await ctxB.close()
  }
})

test('上传失败重试：第 2 张 502 后点重试成功，第 1 张已上传的不重传', async ({ page, noise }, testInfo) => {
  noise.allow.push(...BROWSER_NETWORK_NOISE)
  const text = uniqueNote(testInfo, '重试不重传')
  await openPlaza(page)

  let uploadCalls = 0
  await page.route('**/api/post-images', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    uploadCalls += 1
    if (uploadCalls === 2) {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'network', reason: '网络开小差了，请稍后重试' } }),
      })
      return
    }
    await route.continue()
  })

  const c = await openComposer(page, [IMAGES.land.file, IMAGES.port.file])
  await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-publish').click()

  await expect(c.getByTestId('composer-upload-failed')).toBeVisible({ timeout: 10_000 })
  await expect(c.getByTestId('composer-upload-failed-title')).toHaveText('第 2 张没传上去')
  await expect(c.locator('[data-upload-failed="true"]')).toHaveCount(1)

  await c.getByTestId('composer-upload-retry').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(cards(page).filter({ hasText: text }).first()).toBeVisible({ timeout: 10_000 })
  // 2 张图：第 1 张成功 + 第 2 张失败 + 重试第 2 张成功 = 3 次，第 1 张未重传
  expect(uploadCalls).toBe(3)
})

test('图片空间已满（503）：不标缩略图描边，无字先引导写字，有字可「去掉图片，只发文字」', async ({ page, noise }, testInfo) => {
  noise.allow.push(...BROWSER_NETWORK_NOISE)
  const text = uniqueNote(testInfo, '空间满纯文')
  await openPlaza(page)

  await page.route('**/api/post-images', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'unavailable', reason: '图片空间已满，先发纯文字吧' } }),
    })
  })

  const c = await openComposer(page, [IMAGES.land.file])
  await c.getByTestId('composer-publish').click()

  await expect(c.getByTestId('composer-upload-failed-title')).toHaveText('图片传不上去', { timeout: 10_000 })
  await expect(c.locator('[data-upload-failed="true"]')).toHaveCount(0)
  await expect(c.getByTestId('composer-upload-retry')).toHaveCount(0)
  await expect(c.getByTestId('composer-upload-drop')).toHaveText('先写几句话')

  await c.getByTestId('composer-text').fill(text)
  await expect(c.getByTestId('composer-upload-drop')).toHaveText('去掉图片，只发文字')
  await c.getByTestId('composer-upload-drop').click()

  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(cards(page).filter({ hasText: text }).first()).toBeVisible({ timeout: 10_000 })
})

test('图片带位置信息（400）：不给重试，点「去掉这张」后发出剩余图片', async ({ page, noise }, testInfo) => {
  noise.allow.push(...BROWSER_NETWORK_NOISE)
  const text = uniqueNote(testInfo, '去坏图重发')
  await openPlaza(page)

  let n = 0
  await page.route('**/api/post-images', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    n += 1
    if (n === 1) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'invalid_input', reason: '图片里带有位置等信息，换一张再试' } }),
      })
      return
    }
    await route.continue()
  })

  const c = await openComposer(page, [IMAGES.land.file, IMAGES.port.file])
  await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-publish').click()

  await expect(c.getByTestId('composer-upload-failed-title')).toHaveText('第 1 张没传上去', { timeout: 10_000 })
  await expect(c.getByTestId('composer-upload-failed')).toContainText('图片里带有位置等信息')
  await expect(c.getByTestId('composer-upload-retry')).toHaveCount(0)
  await c.getByTestId('composer-upload-drop').click()

  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  const card = cards(page).filter({ hasText: text }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  const img = card.locator('img').first()
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
})

test('发帖地点搜索（假高德）：显示住处提醒、发帖不含坐标、卡片显示城市与地点名', async ({ page }, testInfo) => {
  const text = uniqueNote(testInfo, '搜地点帖')
  const placeQuery = '西湖咖啡馆'
  await openPlaza(page)
  const api = recordApi(page)

  const c = await openComposer(page)
  await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-place-search').click()

  const searchView = c.getByTestId('composer-place-search-view')
  await expect(searchView).toBeVisible()
  const box = searchView.getByRole('searchbox', { name: '搜索地点' })
  await box.fill(placeQuery)
  await box.press('Enter')

  const firstHit = searchView.getByTestId('place-hit').first()
  await expect(firstHit).toContainText(placeQuery, { timeout: 10_000 })
  await firstHit.click()

  await expect(c.getByTestId('composer-place-searched')).toContainText(`北京 · ${placeQuery}`)
  await expect(c.getByTestId('composer-place-warning')).toContainText('地点会公开显示，别选住处')

  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })

  const createReq = api.find((l) => l.method === 'POST' && /\/api\/posts$/.test(new URL(l.url).pathname))
  expect(createReq?.body).toBeTruthy()
  const payload = JSON.parse(createReq!.body!) as Record<string, unknown>
  expect(payload.searchedPlace).toEqual({ name: placeQuery, city: '北京市' })
  expect(createReq!.body).not.toMatch(/lat|lng|116\.48|39\.99/)

  const card = cards(page).filter({ hasText: text }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
  await expect(page.getByTestId('post-detail')).toContainText(`北京 · ${placeQuery}`)
  await assertPrivacy(page)
})
