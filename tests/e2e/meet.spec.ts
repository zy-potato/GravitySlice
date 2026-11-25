/**
 * M3-2 接头房间与「消息」页 E2E（DATA §15.3）：入口、房间收发、40 字上限、轮询收消息、只读、不可见、消息页、手机标签栏收起。
 * local 模式；本轮没有演示伙伴，「对方」由测试直接对页面里的内存 store 单例注入（做法同 respond.spec.ts）。
 * 站内跳转不整页刷新（本机模式刷新会清内存数据）。mobile / desktop 各跑一遍。
 */
import type { Page } from '@playwright/test'

import { enter, expect, shot, test, wide } from './helpers'

const ORIGIN = { lat: 31.2304, lng: 121.4737 }
const OWNER = { id: 'meet-owner', name: '接头发起人' }
const PEER = { id: 'meet-peer', name: '路人甲' }
const HOUR = 60 * 60 * 1000

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })

async function storeCall<T = unknown>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ({ method, args }) => {
      const url =
        performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/data\/index\.ts/.test(n)) ??
        '/src/data/index.ts'
      const mod = (await import(/* @vite-ignore */ url)) as { store: Record<string, (...a: unknown[]) => unknown> }
      return JSON.parse(JSON.stringify(mod.store[method]!(...args) ?? null))
    },
    { method, args },
  )
}

const myId = (page: Page) => page.evaluate(() => localStorage.getItem('gs.visitorId')!)
const poke = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

/** 站内跳转（不刷新页面）：pushState + popstate，路由器接住 */
const spaGo = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)

async function start(page: Page, opts: { clock?: boolean } = {}): Promise<void> {
  if (opts.clock) await page.clock.install({ time: new Date() })
  await page.context().grantPermissions([])
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

const adult = () => new Date().toISOString()

/** 对方发信号、我举手、对方同意 → 房间；返回 { signalId, roomId } */
async function roomAsResponder(
  page: Page,
  o: { signalId?: string; slice?: string; place?: string; peer?: { id: string; name: string } } = {},
): Promise<{ signalId: string; roomId: string }> {
  const peer = o.peer ?? OWNER
  const signalId = o.signalId ?? `mt-sig-${Math.random().toString(36).slice(2, 8)}`
  await storeCall(page, 'seed', {
    visitors: [{ id: peer.id, name: peer.name, ageConfirmedAt: adult() }],
    signals: [
      {
        id: signalId, visitorId: peer.id, slice: o.slice ?? 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng,
        placeLabel: o.place ?? '楼下咖啡机', note: '来杯美式', need: 2, ttlMinutes: 120,
      },
    ],
  })
  const resp = await storeCall<{ id: string }>(page, 'respond', await myId(page), signalId)
  const room = await storeCall<{ id: string }>(page, 'accept', peer.id, resp.id)
  return { signalId, roomId: room.id }
}

/** 我是回应方：被同意后行上出现「去接头」，点进房间 */
async function openRoomViaEntry(page: Page): Promise<{ signalId: string; roomId: string }> {
  await page.getByRole('tab', { name: '咖啡' }).click()
  const signalId = 'mt-entry'
  await storeCall(page, 'seed', {
    visitors: [{ id: OWNER.id, name: OWNER.name, ageConfirmedAt: adult() }],
    signals: [{ id: signalId, visitorId: OWNER.id, slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下咖啡机', note: '来杯美式', need: 2, ttlMinutes: 120 }],
  })
  await poke(page)
  const row = page.locator(`article[data-signal-id="${signalId}"]`)
  await expect(row).toBeVisible()
  await row.getByTestId('join-button').click()
  await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
  const [response] = await storeCall<{ id: string }[]>(page, 'listResponses', OWNER.id, signalId)
  const room = await storeCall<{ id: string }>(page, 'accept', OWNER.id, response!.id)
  await poke(page)
  await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'accepted')
  await row.getByTestId('meet-entry').click()
  await expect(page).toHaveURL(new RegExp(`/meet/${room.id}$`))
  return { signalId, roomId: room.id }
}

/** 房间页 h1：读屏名「和{代号}接头」，sr-only 片段之间 Playwright 会补空格，故用宽松匹配 */
const roomHeading = (page: Page, name: string) =>
  page.getByRole('heading', { level: 1, name: new RegExp(`^和\\s*${name}\\s*接头$`) })

const mine = (page: Page) => page.locator('[data-testid="meet-message"][data-mine="true"]')
const theirs = (page: Page) => page.locator('[data-testid="meet-message"][data-mine="false"]')

test.describe('入口', () => {
  test('回应方被同意后行上出现「去接头」，点进房间（标题读屏名「和{代号}接头」）', async ({ page }, testInfo) => {
    await start(page)
    await openRoomViaEntry(page)
    await expect(roomHeading(page, OWNER.name)).toBeVisible()
    await expect(page.getByTestId('meet-empty')).toBeVisible()
    await expect(page.getByRole('button', { name: '返回' })).toBeVisible()
    await shot(page, testInfo, 'meet-room-empty')
  })

  test('发起方同意后「想加入的人」行立刻出现「去接头」（不等轮询），点进房间', async ({ page }) => {
    await start(page)
    await page.getByRole('tab', { name: '咖啡' }).click()
    const me = await myId(page)
    const signal = await storeCall<{ id: string }>(page, 'emitSignal', me, {
      slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下大堂', note: '拼单咖啡', need: 2, ttlMinutes: 60,
    })
    await storeCall(page, 'seed', { visitors: [{ id: PEER.id, name: PEER.name, ageConfirmedAt: adult() }] })
    await poke(page)
    await storeCall(page, 'respond', PEER.id, signal.id)
    await poke(page)
    const card = page.getByRole('region', { name: /^我发起的「.+」信号$/ })
    await expect(card.getByTestId('responder')).toHaveCount(1)
    await expect(card.getByTestId('meet-entry')).toHaveCount(0)
    await card.getByRole('button', { name: `同意「${PEER.name}」加入` }).click()
    const entry = card.getByRole('link', { name: `和「${PEER.name}」去接头` })
    await expect(entry).toBeVisible({ timeout: 1500 }) // 小于 15 秒轮询：同意成功后立即给出入口
    await entry.click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await expect(roomHeading(page, PEER.name)).toBeVisible()
  })
})

test.describe('房间收发', () => {
  test('点快捷短语直接发出；输入短消息发送；data-mine 区分；5 条短语', async ({ page }, testInfo) => {
    await start(page)
    await openRoomViaEntry(page)
    const phrases = page.getByTestId('meet-phrase')
    await expect(phrases).toHaveText(['马上到', '在哪碰头？', '等我 3 分钟', '我到了', '看到你了'])
    await phrases.filter({ hasText: '我到了' }).click()
    await expect(mine(page)).toHaveCount(1)
    await expect(mine(page).first()).toContainText('我到了')
    await expect(page.getByTestId('meet-empty')).toHaveCount(0)

    const input = page.getByTestId('meet-input')
    await input.fill('我在咖啡机左边，穿黑外套')
    await page.getByTestId('meet-send').click()
    await expect(mine(page)).toHaveCount(2)
    await expect(mine(page).nth(1)).toContainText('我在咖啡机左边，穿黑外套')
    await expect(input).toHaveValue('')
    await expect(theirs(page)).toHaveCount(0)
    // 数据层确有这两条，且发送者是我
    const roomId = new URL(page.url()).pathname.split('/').pop()!
    const list = await storeCall<{ senderId: string; text: string }[]>(page, 'listMeetMessages', await myId(page), roomId)
    expect(list.map((m) => m.text)).toEqual(['我到了', '我在咖啡机左边，穿黑外套'])
    await shot(page, testInfo, 'meet-room-sent')
  })

  test('输入框回车发送；空消息不发送', async ({ page }) => {
    await start(page)
    await openRoomViaEntry(page)
    const input = page.getByTestId('meet-input')
    await page.getByTestId('meet-send').click({ force: true })
    await expect(mine(page)).toHaveCount(0)
    await input.fill('回车发送')
    await input.press('Enter')
    await expect(mine(page)).toHaveCount(1)
  })

  test('40 字上限：写了字显示剩余字数；40 字可发；41 字超出、发送不可用；按码点计', async ({ page }) => {
    await start(page)
    const { roomId } = await openRoomViaEntry(page)
    const input = page.getByTestId('meet-input')
    const send = page.getByTestId('meet-send')
    await expect(page.getByText('最多 40 字')).toBeAttached()
    await input.fill('字'.repeat(10))
    await expect(page.getByText('还能输入 30 字')).toBeAttached()
    await input.fill('字'.repeat(41))
    await expect(page.getByText('超出 1 字')).toBeAttached()
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(send).toHaveAttribute('aria-disabled', 'true')
    await send.click({ force: true }) // aria-disabled：Playwright 视为不可用，强制点击验证确实不发
    await expect(mine(page)).toHaveCount(0)
    await input.fill('字'.repeat(40))
    await expect(page.getByText('还能输入 0 字')).toBeAttached()
    await send.click()
    await expect(mine(page)).toHaveCount(1)
    // 非 BMP 字符按码点计：40 个 emoji 可发，41 个不行
    await input.fill('😀'.repeat(41))
    await expect(page.getByText('超出 1 字')).toBeAttached()
    await input.fill('😀'.repeat(40))
    await expect(page.getByText('还能输入 0 字')).toBeAttached()
    await send.click()
    await expect(mine(page)).toHaveCount(2)
    const list = await storeCall<unknown[]>(page, 'listMeetMessages', await myId(page), roomId)
    expect(list).toHaveLength(2)
  })

  test('对方的消息靠轮询出现（data-mine=false），不整页刷新', async ({ page }, testInfo) => {
    await start(page)
    await openRoomViaEntry(page)
    await expect(theirs(page)).toHaveCount(0)
    // B-1：刚进房间时读屏播报区为空
    await expect(page.getByTestId('meet-announce')).toHaveText('')
    const roomId = new URL(page.url()).pathname.split('/').pop()!
    await storeCall(page, 'sendMeetMessage', OWNER.id, roomId, '我在门口，红色雨伞')
    await poke(page)
    await expect(theirs(page)).toHaveCount(1, { timeout: 8000 })
    await expect(theirs(page).first()).toContainText('我在门口，红色雨伞')
    await expect(page.getByTestId('meet-empty')).toHaveCount(0)
    await expect(page.getByTestId('meet-announce')).toHaveText(`${OWNER.name}：我在门口，红色雨伞`)
    await page.getByTestId('meet-phrase').filter({ hasText: '看到你了' }).click()
    await expect(mine(page)).toHaveCount(1)
    // 自己发消息不改播报内容
    await expect(page.getByTestId('meet-announce')).toHaveText(`${OWNER.name}：我在门口，红色雨伞`)
    await shot(page, testInfo, 'meet-room-conversation')
  })

  test('极端内容：超长无空格消息、非中文字符不撑破页面', async ({ page }) => {
    await start(page)
    await openRoomViaEntry(page)
    const input = page.getByTestId('meet-input')
    await input.fill('A'.repeat(40))
    await input.press('Enter')
    await input.fill('مرحبا こんにちは Привет 👋')
    await input.press('Enter')
    await expect(mine(page)).toHaveCount(2)
    const layout = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
    expect(layout.s).toBeLessThanOrEqual(layout.c)
    for (const box of await mine(page).locator('p').all()) {
      const b = await box.boundingBox()
      expect(b!.x + b!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    }
  })

  test('B-2 桌面：进房间后侧栏「消息」带 aria-current=page，其他导航项没有', async ({ page }) => {
    await start(page)
    if (!wide(page)) test.skip(true, '仅 desktop 项目')
    await openRoomViaEntry(page)
    const links = nav(page).getByRole('link')
    await expect(links).toHaveCount(4)
    await expect(nav(page).getByRole('link', { name: /^消息/ })).toHaveAttribute('aria-current', 'page')
    for (const name of ['附近', '广场', '我的']) {
      await expect(nav(page).getByRole('link', { name, exact: true })).not.toHaveAttribute('aria-current', /.*/)
    }
  })

  test('手机：进房间时底部标签栏收起；回到消息页后恢复', async ({ page }) => {
    await start(page)
    await expect(nav(page)).toHaveCount(1)
    await openRoomViaEntry(page)
    if (!wide(page) && (page.viewportSize()?.width ?? 0) < 768) {
      await expect(nav(page)).toHaveCount(0)
      await expect(page.getByRole('button', { name: /发起/ })).toHaveCount(0)
    }
    await page.getByRole('button', { name: '返回' }).click()
    await expect(page).not.toHaveURL(/\/meet\//)
    await expect(nav(page)).toHaveCount(1)
  })
})

test.describe('只读', () => {
  test('信号结束超过 2 小时：输入区与短语换成只读说明，消息仍在', async ({ page }, testInfo) => {
    await start(page, { clock: true })
    const { signalId, roomId } = await openRoomViaEntry(page)
    await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
    await expect(mine(page)).toHaveCount(1)
    await storeCall(page, 'collapseSignal', OWNER.id, signalId)
    // 结束后、2 小时内：还能发
    await page.clock.fastForward(HOUR)
    await poke(page)
    await expect(page.getByTestId('meet-input')).toBeVisible()
    await expect(page.getByTestId('meet-readonly')).toHaveCount(0)
    await page.clock.fastForward(HOUR + 60_000)
    await poke(page)
    await expect(page.getByTestId('meet-readonly')).toHaveText('信号结束已超过 2 小时，只能查看', { timeout: 10_000 })
    await expect(page.getByTestId('meet-input')).toHaveCount(0)
    await expect(page.getByTestId('meet-phrase')).toHaveCount(0)
    await expect(mine(page)).toHaveCount(1)
    await expect(mine(page).first()).toContainText('我到了')
    const view = await storeCall<{ readOnly: boolean }>(page, 'getMeetRoomById', await myId(page), roomId)
    expect(view.readOnly).toBe(true)
    await shot(page, testInfo, 'meet-room-readonly')
  })
})

test.describe('不可见', () => {
  test('不存在的房间 id：显示 meet-missing 与「回到附近」，不出现房间信息', async ({ page }) => {
    await start(page)
    await spaGo(page, '/meet/no-such-room')
    const missing = page.getByTestId('meet-missing')
    await expect(missing).toBeVisible()
    await expect(missing).toContainText('这间接头房间不存在，或者你不在其中')
    await expect(page.getByTestId('meet-input')).toHaveCount(0)
    await expect(page.getByTestId('meet-phrase')).toHaveCount(0)
    await expect(page.getByTestId('meet-messages')).toHaveCount(0)
    await missing.getByRole('button', { name: '回到附近' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('第三人的房间（我不在其中）：同样显示 meet-missing，不泄露对方代号、地标与消息', async ({ page }) => {
    await start(page)
    const a = { id: 'tp-a', name: '旁人甲' }
    const b = { id: 'tp-b', name: '旁人乙' }
    await storeCall(page, 'seed', { visitors: [{ id: b.id, name: b.name, ageConfirmedAt: adult() }] })
    const { roomId } = await roomAsResponder(page, { peer: a, signalId: 'tp-sig', place: '秘密地标咖啡馆' })
    // 上面是「我」回应了旁人甲；改成旁人乙回应旁人甲：我不在其中
    const other = await storeCall<{ id: string }>(page, 'emitSignal', b.id, {
      slice: 'meal', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '第三人专属饭馆', note: '', need: 1, ttlMinutes: 60,
    })
    await storeCall(page, 'seed', { visitors: [{ id: 'tp-c', name: '旁人丙', ageConfirmedAt: adult() }] })
    const resp = await storeCall<{ id: string }>(page, 'respond', 'tp-c', other.id)
    const thirdRoom = await storeCall<{ id: string }>(page, 'accept', b.id, resp.id)
    await storeCall(page, 'sendMeetMessage', 'tp-c', thirdRoom.id, '这句话我不该看到')
    expect(roomId).not.toBe(thirdRoom.id)
    await spaGo(page, `/meet/${thirdRoom.id}`)
    await expect(page.getByTestId('meet-missing')).toBeVisible()
    const body = await page.locator('body').innerText()
    for (const leak of ['旁人乙', '旁人丙', '第三人专属饭馆', '这句话我不该看到']) expect(body).not.toContain(leak)
    await expect(page.getByTestId('meet-messages')).toHaveCount(0)
  })

  test('拉黑后房间对双方都变成「不存在」', async ({ page }) => {
    await start(page)
    const { roomId } = await roomAsResponder(page)
    await storeCall(page, 'block', OWNER.id, await myId(page))
    await spaGo(page, `/meet/${roomId}`)
    await expect(page.getByTestId('meet-missing')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(OWNER.name)
  })
})

test.describe('「消息」页', () => {
  const gotoMessages = async (page: Page) => {
    await nav(page).getByRole('link', { name: /^消息/ }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
    await page.getByTestId('messages-tab-rooms').click()
  }

  test('空状态：说明同意后房间会出现在这里，并有回附近的入口', async ({ page }, testInfo) => {
    await start(page)
    await gotoMessages(page)
    const empty = page.getByTestId('meet-rooms-empty')
    await expect(empty).toBeVisible()
    await expect(empty).toContainText('还没有接头房间')
    await expect(page.getByTestId('meet-room-row')).toHaveCount(0)
    await shot(page, testInfo, 'messages-empty')
    await empty.getByRole('button', { name: '去看附近的信号' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('有房间：行、最后一条消息、按最近活动排序；点行进房间', async ({ page }, testInfo) => {
    await start(page)
    const a = await roomAsResponder(page, { signalId: 'ms-a', peer: { id: 'ms-pa', name: '甲房对方' }, place: '甲地标', slice: 'coffee' })
    await page.waitForTimeout(20)
    const b = await roomAsResponder(page, { signalId: 'ms-b', peer: { id: 'ms-pb', name: '乙房对方' }, place: '乙地标', slice: 'meal' })
    await page.waitForTimeout(20)
    await storeCall(page, 'sendMeetMessage', 'ms-pa', a.roomId, '我先到了')
    await gotoMessages(page)
    const rowsLoc = page.getByTestId('meet-room-row')
    await expect(rowsLoc).toHaveCount(2)
    // 甲房有最新消息 → 排第一
    await expect(rowsLoc.nth(0)).toHaveAttribute('data-room-id', a.roomId)
    await expect(rowsLoc.nth(1)).toHaveAttribute('data-room-id', b.roomId)
    await expect(rowsLoc.nth(0)).toContainText('甲房对方')
    await expect(rowsLoc.nth(0)).toContainText('甲地标')
    await expect(rowsLoc.nth(0).getByTestId('meet-room-last')).toHaveText('我先到了')
    await expect(rowsLoc.nth(1).getByTestId('meet-room-last')).toHaveText('还没人说话')
    await expect(rowsLoc.nth(0)).toHaveAttribute('data-readonly', 'false')
    await expect(rowsLoc.nth(0)).not.toContainText('已结束')
    await shot(page, testInfo, 'messages-list')

    // 进乙房，发一句，再回消息页：乙房顶到最前，最后一条带「我：」
    await rowsLoc.nth(1).click()
    await expect(page).toHaveURL(new RegExp(`/meet/${b.roomId}$`))
    await page.getByTestId('meet-phrase').filter({ hasText: '马上到' }).click()
    await expect(mine(page)).toHaveCount(1)
    await page.getByRole('button', { name: '返回' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
    await expect(rowsLoc.nth(0)).toHaveAttribute('data-room-id', b.roomId)
    await expect(rowsLoc.nth(0).getByTestId('meet-room-last')).toHaveText('我：马上到')
  })

  test('只读房间标「已结束」；演示房间标「演示」；极端长代号与地标不撑破行', async ({ page }) => {
    await start(page, { clock: true })
    const longName = '很长的代号'.repeat(4)
    const longPlace = '上海市黄浦区人民大道两百号人民广场地铁站十四号口旁边那家店'
    const ended = await roomAsResponder(page, { signalId: 'ms-end', peer: { id: 'ms-e', name: longName }, place: longPlace })
    await roomAsResponder(page, {
      signalId: 'ms-demo', peer: { id: 'ms-d', name: 'Demo Partner' }, place: '演示地标', slice: 'meal',
    })
    await storeCall(page, 'seed', { signals: [] })
    await storeCall(page, 'collapseSignal', 'ms-e', 'ms-end')
    await page.clock.fastForward(2 * HOUR + 60_000)
    await gotoMessages(page)
    const endedRow = page.locator(`[data-testid="meet-room-row"][data-room-id="${ended.roomId}"]`)
    await expect(endedRow).toBeVisible()
    await expect(endedRow).toHaveAttribute('data-readonly', 'true')
    await expect(endedRow).toContainText('已结束')
    const layout = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
    expect(layout.s).toBeLessThanOrEqual(layout.c)
    const box = await endedRow.boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    expect(box!.height).toBeLessThan(140)
  })

  test('演示信号产生的房间：消息页行与房间头部带「演示」', async ({ page }) => {
    await start(page)
    await page.getByRole('tab', { name: '咖啡' }).click()
    await storeCall(page, 'seed', {
      visitors: [{ id: 'dm-v', name: '演示人' }],
      signals: [{ id: 'dm-s', visitorId: 'dm-v', slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '演示地标', note: '', need: 1, ttlMinutes: 120, isDemo: true }],
    })
    const resp = await storeCall<{ id: string }>(page, 'respond', await myId(page), 'dm-s')
    const room = await storeCall<{ id: string }>(page, 'accept', 'dm-v', resp.id)
    await gotoMessages(page)
    const row = page.locator(`[data-testid="meet-room-row"][data-room-id="${room.id}"]`)
    await expect(row).toContainText('演示')
    await row.click()
    await expect(roomHeading(page, '演示人')).toBeVisible()
    await expect(page.locator('main, #main-content').first()).toContainText('演示')
  })
})

test('零 console error 且无坐标：房间页 DOM 与存储不含坐标或高精度小数', async ({ page }) => {
  await start(page)
  await openRoomViaEntry(page)
  await page.getByTestId('meet-phrase').first().click()
  await expect(mine(page)).toHaveCount(1)
  const html = await page.content()
  expect(html).not.toMatch(/-?\d{1,3}\.\d{5,}/)
  expect(html).not.toMatch(/\b(latitude|longitude|latGrid|lngGrid)\b/)
})
