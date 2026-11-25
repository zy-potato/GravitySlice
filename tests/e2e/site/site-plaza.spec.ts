/**
 * M3.5-4b / M3.5-4c 广场帖子、图片、评论与转信号 E2E（site 模式 + 本地假后端，DATA §29、§30）：
 * - 两个独立访客互通图文帖与同感；图片经 POST /api/post-images 分块入库、GET /api/post-images/:id 加载，删帖连带删图（404）
 * - site 模式无视频入口、无 plaza-local-note、本机 IndexedDB 不保存站点帖、评论区在站点帖开放
 * - 上传失败重试不重传已成功的图；空间满（503）不标第 1 张描边并按有无文字切按钮；带位置信息（400）去掉这张继续发
 * - 发帖地点搜索（假高德）：显示住处提醒、只发名字与城市、不含坐标
 * - 双访客互通评论、两层回复、删除、举报与「回复时目标已被删」；双访客「转成信号」、计数「已促成 N 个信号」、附近「来自一篇帖子」与删帖后链接消失
 */
import type { Page } from '@playwright/test'
import { cards, composer, demoCards, IMAGES, openComposer, openPlaza, plazaDbCounts, publish } from '../plaza-helpers'
import {
  assertPrivacy,
  BROWSER_NETWORK_NOISE,
  drawer,
  enterAndWait,
  expect,
  nav,
  nearbyRow,
  newVisitorContext,
  pinned,
  readLocalStorage,
  recordApi,
  test,
  toasts,
  uniqueNote,
  wide,
} from './site-helpers'

async function sendSiteComment(page: Page, text: string): Promise<void> {
  const box = page.getByTestId('comment-input')
  if (!wide(page) && !(await box.isVisible())) {
    await page.getByTestId('comment-entry').click()
    await expect(box).toBeVisible()
  }
  await box.fill(text)
  const sendBtn = page.getByTestId('comment-send')
  await expect(sendBtn).not.toHaveAttribute('aria-disabled', 'true')
  await sendBtn.click()
  if (wide(page)) await expect(box).toHaveValue('', { timeout: 10_000 })
  else await expect(page.locator('[data-testid="comment-composer"][data-variant="dock"]')).toHaveCount(0, { timeout: 10_000 })
}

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

test('双访客互通图文帖与同感；不写本机库、评论区开放、删帖连带删图、隐私通过', async ({ browser, page }, testInfo) => {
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

    // A 刷新后看到同感数 = 1，进详情看到开放评论区且隐私通过
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible({ timeout: 10_000 })
    const cardAAfter = cards(page).filter({ hasText: text }).first()
    await expect(cardAAfter).toBeVisible({ timeout: 10_000 })
    await expect(cardAAfter.locator('xpath=..').getByTestId('post-card-like').getByTestId('post-likes')).toHaveText('1')

    await cardAAfter.click()
    await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('post-text')).toHaveText(text)
    await expect(page.getByTestId('comments-closed')).toHaveCount(0)
    await expect(page.getByTestId('post-comments')).toBeVisible()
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

test('双访客评论、两层回复、删除、举报与「回复时目标已被删」（M3.5-4c）', async ({ browser, page, noise }, testInfo) => {
  test.setTimeout(90_000)
  // 「回复时目标已被删」会触发预期中的 404 响应
  noise.allow.push(...BROWSER_NETWORK_NOISE)
  const postText = uniqueNote(testInfo, '站点评论帖')
  const c1Text = uniqueNote(testInfo, 'B的一级评论')
  const r1Text = uniqueNote(testInfo, 'A回复B')
  const r2Text = uniqueNote(testInfo, 'B再回A')
  const c2Text = uniqueNote(testInfo, '待删目标')
  const orphanDraft = uniqueNote(testInfo, '晚了一步的回复')

  await openPlaza(page)
  await publish(page, { text: postText })
  const cardA = cards(page).filter({ hasText: postText }).first()
  await expect(cardA).toBeVisible({ timeout: 10_000 })
  const postId = await cardA.getAttribute('data-post-id')
  expect(postId).toBeTruthy()
  await cardA.click()
  await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('post-comments')).toBeVisible()

  const ctxB = await newVisitorContext(browser, testInfo)
  const pageB = await ctxB.newPage()
  await ctxB.grantPermissions([])
  try {
    await enterAndWait(pageB)
    await pageB.goto(`/plaza/${postId}`)
    await expect(pageB.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    await expect(pageB.getByTestId('post-comments')).toBeVisible()

    // B 发一级评论 c1
    await sendSiteComment(pageB, c1Text)
    const threadB = pageB.getByTestId('comment-thread').filter({ hasText: c1Text }).first()
    await expect(threadB).toBeVisible({ timeout: 10_000 })
    await expect(pageB.getByTestId('comments-total')).toContainText('1')

    // A 刷新看到 B 的 c1，并回复 c1 → r1
    await page.reload()
    await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    const threadA = page.getByTestId('comment-thread').filter({ hasText: c1Text }).first()
    await expect(threadA).toBeVisible({ timeout: 10_000 })
    await threadA.getByTestId('comment').getByTestId('comment-reply-button').click()
    await expect(page.getByTestId('comment-reply-hint')).toBeVisible()
    await sendSiteComment(page, r1Text)
    await expect(threadA.getByTestId('comment-reply').filter({ hasText: r1Text })).toBeVisible({ timeout: 10_000 })

    // B 刷新看到 A 的回复 r1（带「作者」小标），并回复 r1 → r2（带 replyTo）
    await pageB.reload()
    await expect(pageB.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    const threadB2 = pageB.getByTestId('comment-thread').filter({ hasText: c1Text }).first()
    const r1OnB = threadB2.getByTestId('comment-reply').filter({ hasText: r1Text }).first()
    await expect(r1OnB).toBeVisible({ timeout: 10_000 })
    await expect(r1OnB.getByTestId('comment-tag-author')).toContainText('作者')
    await r1OnB.getByTestId('comment-reply-button').click()
    await expect(pageB.getByTestId('comment-reply-hint')).toBeVisible()
    await sendSiteComment(pageB, r2Text)
    const r2OnB = threadB2.getByTestId('comment-reply').filter({ hasText: r2Text }).first()
    await expect(r2OnB).toBeVisible({ timeout: 10_000 })
    await expect(r2OnB.getByTestId('comment-reply-to')).toBeVisible()
    await expect(pageB.getByTestId('comments-total')).toContainText('3')

    // 刷新后仍在，且站点评论不写入 localStorage 的本机评论
    await pageB.reload()
    await expect(pageB.getByTestId('comments-total')).toContainText('3', { timeout: 10_000 })
    const storedB = await readLocalStorage(pageB)
    const commentEntriesB = Object.entries(storedB).filter(([k]) => k.startsWith('gs.comments.'))
    for (const [, val] of commentEntriesB) expect(val).not.toContain(c1Text)

    // 「回复时目标已被删」：B 发 c2 → A 点回复 c2 并写好草稿 → B 删 c2 → A 点发送，收到提示且草稿保留
    await sendSiteComment(pageB, c2Text)
    const c2OnB = pageB.getByTestId('comment-thread').filter({ hasText: c2Text }).first()
    await expect(c2OnB).toBeVisible({ timeout: 10_000 })

    await page.reload()
    await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    const c2OnA = page.getByTestId('comment-thread').filter({ hasText: c2Text }).first()
    await expect(c2OnA).toBeVisible({ timeout: 10_000 })
    await c2OnA.getByTestId('comment').getByTestId('comment-reply-button').click()
    await expect(page.getByTestId('comment-reply-hint')).toBeVisible()
    const inputA = page.getByTestId('comment-input')
    await inputA.fill(orphanDraft)

    // B 删掉 c2
    await c2OnB.getByTestId('comment').getByTestId('comment-delete').click()
    await c2OnB.getByTestId('comment').getByTestId('comment-delete-confirm').click()
    await expect(pageB.getByTestId('comment-thread').filter({ hasText: c2Text })).toHaveCount(0, { timeout: 10_000 })

    // A 发送：目标已不在 → 轻提示「你回复的那条已经不在了」，回复对象取消，草稿仍在，列表重取后 c2 消失
    await inputA.press('Enter')
    await expect(toasts(page).filter({ hasText: '你回复的那条已经不在了' })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('comment-reply-hint')).toHaveCount(0)
    await expect(page.getByTestId('comment-thread').filter({ hasText: c2Text })).toHaveCount(0, { timeout: 10_000 })
    if (wide(page)) {
      await expect(inputA).toHaveValue(orphanDraft)
    } else {
      await expect(page.getByTestId('comment-input')).toHaveValue(orphanDraft)
      await inputA.fill('')
      await inputA.press('Escape')
    }

    // A 举报 B 的 c1 → 对 A 立即消失（含其回复），B 刷新后照旧可见
    const c1OnA = page.getByTestId('comment-thread').filter({ hasText: c1Text }).first()
    await expect(c1OnA).toBeVisible({ timeout: 10_000 })
    await c1OnA.getByTestId('comment').getByTestId('comment-more').click()
    const sheet = page.getByTestId('safety-sheet')
    await expect(sheet).toBeVisible()
    await sheet.getByTestId('safety-report').click()
    await sheet.getByTestId('safety-reason').first().click()
    await expect(toasts(page).filter({ hasText: '已收到举报' })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('comment-thread').filter({ hasText: c1Text })).toHaveCount(0, { timeout: 10_000 })

    await pageB.reload()
    await expect(pageB.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
    await expect(pageB.getByTestId('comments-total')).toContainText('3', { timeout: 10_000 })

    // B 删自己的一级评论 c1 → 整组连带回复消失
    const c1FinalB = pageB.getByTestId('comment-thread').filter({ hasText: c1Text }).first()
    await c1FinalB.getByTestId('comment').getByTestId('comment-delete').click()
    await c1FinalB.getByTestId('comment').getByTestId('comment-delete-confirm').click()
    await expect(pageB.getByTestId('comment-thread').filter({ hasText: c1Text })).toHaveCount(0, { timeout: 10_000 })
    await expect(pageB.getByTestId('comments-total')).toContainText('还没有', { timeout: 10_000 })

    await assertPrivacy(page)
    await assertPrivacy(pageB)
  } finally {
    await ctxB.close()
  }
})

test('双访客转成信号：计数「已促成 1 个信号」、附近「来自一篇帖子」回原帖与删帖后链接消失（M3.5-4c）', async ({ browser, page }, testInfo) => {
  const postText = uniqueNote(testInfo, '双人转信号咖啡')
  await openPlaza(page)

  // A 发一条关联「咖啡」切片的站点帖
  const c = await openComposer(page)
  await c.getByTestId('composer-text').fill(postText)
  await c.getByTestId('composer-slices').getByRole('radio', { name: /^咖啡/ }).click()
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })

  const cardA = cards(page).filter({ hasText: postText }).first()
  await expect(cardA).toBeVisible({ timeout: 10_000 })
  const postId = await cardA.getAttribute('data-post-id')
  expect(postId).toBeTruthy()
  await cardA.click()
  await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('post-signal-count')).toHaveCount(0)

  const ctxB = await newVisitorContext(browser, testInfo)
  const pageB = await ctxB.newPage()
  await ctxB.grantPermissions([])
  try {
    await enterAndWait(pageB)
    await pageB.goto(`/plaza/${postId}`)
    await expect(pageB.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })

    // B 点「转成信号」→ 直达第 ③ 步，发出信号
    await pageB.getByTestId('post-to-signal').click()
    const d = drawer(pageB)
    await expect(d).toBeVisible()
    await expect(d.getByTestId('emit-source')).toBeVisible()
    await expect(d.getByRole('heading', { name: '确认一下，就能发出' })).toBeVisible()
    await d.getByRole('button', { name: '发出信号' }).click()
    await expect(drawer(pageB)).toHaveCount(0, { timeout: 10_000 })

    // B 回到附近页：置顶卡片有「来自一篇帖子」，点了回到 A 的帖子并看到「已促成 1 个信号」
    await expect(pageB).toHaveURL(/\/$/)
    const myCardB = pinned(pageB)
    await expect(myCardB).toBeVisible({ timeout: 10_000 })
    const sourceB = myCardB.getByTestId('signal-source')
    await expect(sourceB).toHaveText('来自一篇帖子')
    await sourceB.click()
    await expect(pageB).toHaveURL(new RegExp(`/plaza/${postId}$`))
    await expect(pageB.getByTestId('post-signal-count')).toHaveText('已促成 1 个信号', { timeout: 10_000 })

    // A 刷新帖子详情也看到「已促成 1 个信号」
    await page.reload()
    await expect(page.getByTestId('post-signal-count')).toHaveText('已促成 1 个信号', { timeout: 10_000 })

    // A 去附近页切到「咖啡」：看到 B 的信号带「来自一篇帖子」，点了能回原帖（手机详情页隐藏底栏，先返回广场再进附近）
    if (!wide(page)) {
      await page.getByTestId('post-back').click()
      await expect(page).toHaveURL(/\/plaza$/)
    }
    await nav(page).getByRole('link', { name: '附近' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await page.getByRole('tab', { name: '咖啡' }).click()
    const bSignalOnA = nearbyRow(page, postText).first()
    await expect(bSignalOnA).toBeVisible({ timeout: 10_000 })
    const sourceOnA = bSignalOnA.getByTestId('signal-source')
    await expect(sourceOnA).toHaveText('来自一篇帖子')
    await sourceOnA.click()
    await expect(page).toHaveURL(new RegExp(`/plaza/${postId}$`))
    await expect(page.getByTestId('post-detail')).toBeVisible({ timeout: 10_000 })

    // A 删帖 → 回到附近页「咖啡」：B 的信号照在，但「来自一篇帖子」消失
    await page.getByTestId('post-delete').click()
    await page.getByTestId('post-delete-confirm').click()
    await expect(page).toHaveURL(/\/plaza$/)
    await nav(page).getByRole('link', { name: '附近' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await page.getByRole('tab', { name: '咖啡' }).click()
    const bSignalAfter = nearbyRow(page, postText).first()
    await expect(bSignalAfter).toBeVisible({ timeout: 10_000 })
    await expect(bSignalAfter.getByTestId('signal-source')).toHaveCount(0)

    await assertPrivacy(page)
    await assertPrivacy(pageB)
  } finally {
    await ctxB.close()
  }
})
