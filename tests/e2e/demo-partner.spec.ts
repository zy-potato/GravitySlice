/**
 * M3-3 演示伙伴与人满规则 E2E（DATA §16）：local 模式、真实定时器，不注入假调度。
 * - 60 秒全流程计时（M3 验收）：新访客 进入 → 附近 → 想加入 → 对方同意了 → 去接头 → 开场白，「想加入 → 已同意」≤ 6 秒
 * - 发起方：发信号 → 演示访客来举手 → 去看看 → 同意 → 去接头 → 开场白，处处标「演示」
 * - 人齐了：发起方其余待处理行「同意」不可点、「婉拒」可点；别的访客看到「想加入」aria-disabled
 * - 回到附近页演示数据不重建
 * 「对方」中非演示的访客由测试对页面里的内存 store 单例注入（做法同 respond.spec.ts）。mobile / desktop 各跑一遍。
 */
import type { Locator, Page } from '@playwright/test'

import { DEMO_PARTNER_DELAYS } from '@/demo/partner'
import { QUICK_POLL } from '../../src/app/shell/quickPoll'
import { DEMO_PARTNER_OPENERS } from '@/demo/phrases'
import { ageCheckbox, assertPrivacy, expect, recordTiming, shot, test, toasts, wide } from './helpers'

const ORIGIN = { lat: 31.2304, lng: 121.4737 } // 拒绝定位 → 默认地标人民广场
const MAX_ACCEPT_WAIT_MS = 6000
const FLOW_BUDGET_MS = 60_000

const toastAction = (page: Page, text: string): Locator => toasts(page).filter({ hasText: text }).locator('[data-button]')
const pinned = (page: Page) => page.getByRole('region', { name: /^我发起的「.+」信号$/ })
const opener = (page: Page): Locator => page.getByTestId('meet-message').filter({ hasText: anyOpener })
const anyOpener = new RegExp(DEMO_PARTNER_OPENERS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'))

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
const adult = () => new Date().toISOString()

/** 新访客从首屏进入到附近页，返回点「进入」前的时刻（拒绝定位 = 默认地标，演示数据照常生成） */
async function openAsNewVisitor(page: Page): Promise<number> {
  await page.context().grantPermissions([])
  const start = Date.now()
  await page.goto('/')
  await ageCheckbox(page).check()
  await page.getByRole('button', { name: '进入' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  return start
}

/** 附近列表里第一条还能举手的演示信号行 */
async function firstJoinableDemoRow(page: Page): Promise<Locator> {
  const row = page
    .locator('#nearby-panel li article')
    .filter({ hasText: '演示' })
    .filter({ has: page.locator('[data-testid="join-button"]:not([aria-disabled="true"])') })
    .first()
  await expect(row).toBeVisible()
  return row
}

async function emitCoffee(page: Page): Promise<void> {
  await page.getByRole('button', { name: '发起', exact: true }).click()
  const d = page.getByRole('dialog')
  await expect(d).toBeVisible()
  await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await d.getByRole('textbox', { name: /^说一句/ }).fill('来杯美式')
  await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下咖啡机')
  await d.getByRole('button', { name: '下一步' }).click()
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}


test.describe('回应方：演示伙伴', () => {
  test('60 秒全流程：进入 → 附近 → 想加入 → 对方同意了 → 去接头 → 开场白', async ({ page }, testInfo) => {
    const start = await openAsNewVisitor(page)
    const first = await firstJoinableDemoRow(page)
    const seenAt = Date.now()
    const signalId = (await first.getAttribute('data-signal-id'))!
    const row = page.locator(`article[data-signal-id="${signalId}"]`)

    const joinAt = Date.now()
    await row.getByTestId('join-button').click()
    await expect(row.getByTestId('my-response')).toHaveText('等对方同意')
    const toast = toasts(page).filter({ hasText: '对方同意了' })
    await expect(toast).toBeVisible({ timeout: MAX_ACCEPT_WAIT_MS + 2000 })
    const acceptedAt = Date.now()
    await shot(page, testInfo, 'partner-accepted-toast')
    await toastAction(page, '对方同意了').click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    const roomAt = Date.now()
    await expect(opener(page)).toBeVisible({ timeout: 8000 })
    const openerAt = Date.now()
    await shot(page, testInfo, 'partner-room-opener')

    recordTiming(testInfo, '进入→附近出现演示信号', seenAt - start)
    recordTiming(testInfo, '想加入→对方同意了', acceptedAt - joinAt)
    recordTiming(testInfo, '对方同意了→进入房间', roomAt - acceptedAt)
    recordTiming(testInfo, '进入房间→看到开场白', openerAt - roomAt)
    recordTiming(testInfo, '全流程总耗时', openerAt - start)
    expect(acceptedAt - joinAt, '想加入 → 已同意').toBeLessThanOrEqual(MAX_ACCEPT_WAIT_MS)
    expect(openerAt - start, '60 秒全流程').toBeLessThan(FLOW_BUDGET_MS)
    // 延时设计本身不超出约定：同意 + 开场白最长 4000 + 3000 ms
    expect(DEMO_PARTNER_DELAYS.acceptMs[1]).toBeLessThanOrEqual(MAX_ACCEPT_WAIT_MS)
    // 房间标「演示」，开场白来自对方
    await expect(page.locator('main, #main-content').first()).toContainText('演示')
    expect(signalId).toBeTruthy()
    await assertPrivacy(page)
  })

  test('从房间回附近页：演示信号那一行仍是「去接头」，演示数据没有重建', async ({ page }) => {
    await openAsNewVisitor(page)
    const first = await firstJoinableDemoRow(page)
    const signalId = (await first.getAttribute('data-signal-id'))!
    const row = page.locator(`article[data-signal-id="${signalId}"]`)
    const idsBefore = await page.locator('#nearby-panel li article').evaluateAll((els) => els.map((e) => e.getAttribute('data-signal-id')))
    await row.getByTestId('join-button').click()
    await expect(toasts(page).filter({ hasText: '对方同意了' })).toBeVisible({ timeout: 8000 })
    await toastAction(page, '对方同意了').click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await expect(opener(page)).toBeVisible({ timeout: 8000 })
    await page.getByRole('button', { name: '返回' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const back = page.locator(`article[data-signal-id="${signalId}"]`)
    await expect(back).toBeVisible()
    await expect(back.getByTestId('meet-entry')).toHaveText('去接头')
    await expect(back.getByTestId('join-button')).toHaveCount(0)
    const idsAfter = await page.locator('#nearby-panel li article').evaluateAll((els) => els.map((e) => e.getAttribute('data-signal-id')))
    expect(idsAfter.sort()).toEqual(idsBefore.sort())
    // 房间还在，开场白没有被清掉
    await back.getByTestId('meet-entry').click()
    await expect(opener(page)).toBeVisible()
  })
})

test.describe('发起方：演示伙伴', () => {
  test('发信号 → 10 秒内「想加入你的」→ 去看看 → 同意 → 去接头 → 开场白，处处标「演示」', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    await emitCoffee(page)
    await expect(pinned(page)).toBeVisible()
    const emittedAt = Date.now()
    const toast = toasts(page).filter({ hasText: '想加入你的' })
    await expect(toast).toBeVisible({ timeout: 10_000 })
    recordTiming(testInfo, '发信号→想加入你的提示', Date.now() - emittedAt)
    await shot(page, testInfo, 'owner-toast')
    await toastAction(page, '想加入你的').click()
    const list = pinned(page).getByTestId('responders')
    await expect(list).toBeVisible()
    // 「去看看」把焦点交给「想加入的人」，新举手的行带高亮标记（data-moment）
    await expect(list).toBeFocused()
    await expect(list.locator('[data-testid="responder"][data-moment]')).toHaveCount(1)
    const line = list.getByTestId('responder').first()
    await expect(line).toContainText('演示')
    await shot(page, testInfo, 'owner-responders-demo')
    await line.getByRole('button', { name: /^同意「/ }).click()
    const entry = line.getByTestId('meet-entry')
    await expect(entry).toHaveText('去接头')
    await expect(line).toContainText('演示')
    await entry.click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await expect(opener(page)).toBeVisible({ timeout: 8000 })
    await expect(page.locator('main, #main-content').first()).toContainText('演示')
    await shot(page, testInfo, 'owner-room-opener')
    await assertPrivacy(page)
  })
})

test.describe('人齐了', () => {
  test('发起方：need=1 同意一人后显示「人齐了」；其余待处理行「同意」不可点、「婉拒」可点', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    // 经发起抽屉发一条 need=1 的信号（演示伙伴装在 api 上，直接调 store 绕过它）：演示访客来举手后，再注入一位真实访客举手
    await emitCoffee(page)
    const card = pinned(page)
    const list = card.getByTestId('responders')
    await expect(list.getByTestId('responder')).toHaveCount(1, { timeout: 12_000 })
    await storeCall(page, 'seed', { visitors: [{ id: 'full-b', name: '路人乙', ageConfirmedAt: adult() }] })
    const mine = (await storeCall<{ id: string }[]>(page, 'listMySignals', await myId(page)))[0]!
    await storeCall(page, 'respond', 'full-b', mine.id)
    await poke(page)
    await expect(list.getByTestId('responder')).toHaveCount(2, { timeout: 12_000 })
    await expect(card.getByTestId('remaining')).toHaveAttribute('data-remaining', '1')
    const real = list.getByTestId('responder').filter({ hasText: '路人乙' })
    const demo = list.getByTestId('responder').filter({ hasText: '演示' })
    await real.getByRole('button', { name: /^同意「/ }).click()
    await expect(real).toHaveAttribute('data-status', 'accepted')
    await expect(card.getByTestId('remaining')).toHaveAttribute('data-remaining', '0')
    await expect(card.getByTestId('remaining')).toHaveText('人齐了')
    const accept = demo.getByRole('button', { name: /^同意「/ })
    await expect(accept).toHaveAttribute('aria-disabled', 'true')
    await expect(demo.getByRole('button', { name: /^婉拒「/ })).not.toHaveAttribute('aria-disabled', 'true')
    // 点不可点的「同意」不改变状态，且弹出说明轻提示
    await accept.click({ force: true })
    await expect(toasts(page).filter({ hasText: '人已经齐了，无法再同意' })).toBeVisible()
    await expect(demo).toHaveAttribute('data-status', 'pending')
    await shot(page, testInfo, 'full-owner')
    // 婉拒仍可点
    await demo.getByRole('button', { name: /^婉拒「/ }).click()
    await expect(demo).toHaveAttribute('data-status', 'declined')
  })

  test('回应方：别人的信号人齐后，「想加入」aria-disabled 且读屏名带「人齐了」，点了没有任何回应', async ({ page }, testInfo) => {
    await page.context().grantPermissions([])
    await openAsNewVisitor(page)
    await page.getByRole('tab', { name: '咖啡' }).click()
    await storeCall(page, 'seed', {
      visitors: [
        { id: 'full-owner', name: '满员发起人', ageConfirmedAt: adult() },
        { id: 'full-peer', name: '先到的人', ageConfirmedAt: adult() },
      ],
      signals: [
        { id: 'full-sig', visitorId: 'full-owner', slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下咖啡机', note: '来杯美式', need: 1, ttlMinutes: 60 },
      ],
    })
    await poke(page)
    const row = page.locator('article[data-signal-id="full-sig"]')
    await expect(row.getByTestId('join-button')).not.toHaveAttribute('aria-disabled', 'true')
    await expect(row.getByTestId('remaining')).toHaveAttribute('data-remaining', '1')
    // 别人先被同意
    const resp = await storeCall<{ id: string }>(page, 'respond', 'full-peer', 'full-sig')
    await storeCall(page, 'accept', 'full-owner', resp.id)
    await poke(page)
    await expect(row.getByTestId('remaining')).toHaveText('人齐了')
    const join = row.getByTestId('join-button')
    await expect(join).toHaveAttribute('aria-disabled', 'true')
    await expect(join).toHaveAccessibleName(/人齐了/)
    await join.click({ force: true }) // aria-disabled 不是原生 disabled，真实点击会落到按钮上
    await expect(toasts(page).filter({ hasText: '人齐了，这条信号不再接受新的回应' })).toBeVisible()
    await expect(row.getByTestId('my-response')).toHaveCount(0)
    expect(await storeCall<unknown[]>(page, 'listResponses', 'full-owner', 'full-sig')).toHaveLength(1)
    await shot(page, testInfo, 'full-viewer')
    if (!wide(page)) expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  })

  test('回应时刚好人齐：提示展示数据层原因，不出现旧文案，行刷新为人齐了', async ({ page }) => {
    await openAsNewVisitor(page)
    await page.getByRole('tab', { name: '咖啡' }).click()
    await storeCall(page, 'seed', {
      visitors: [
        { id: 'race-owner', name: '抢位发起人', ageConfirmedAt: adult() },
        { id: 'race-peer', name: '手快的人', ageConfirmedAt: adult() },
      ],
      signals: [
        { id: 'race-sig', visitorId: 'race-owner', slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下咖啡机', note: '来杯美式', need: 1, ttlMinutes: 60 },
      ],
    })
    await poke(page)
    const row = page.locator('article[data-signal-id="race-sig"]')
    await expect(row.getByTestId('join-button')).toBeVisible()
    // 不触发轮询：直接让别人占满，再点「想加入」
    const resp = await storeCall<{ id: string }>(page, 'respond', 'race-peer', 'race-sig')
    await storeCall(page, 'accept', 'race-owner', resp.id)
    await row.getByTestId('join-button').click()
    await expect(toasts(page).filter({ hasText: '人齐了，这条信号不再接受新的回应' })).toBeVisible()
    await expect(toasts(page).filter({ hasText: '这条信号刚刚结束了' })).toHaveCount(0)
    await expect(row.getByTestId('remaining')).toHaveText('人齐了')
    await expect(row.getByTestId('my-response')).toHaveCount(0)
  })
})

test.describe('快查并发上限（QUICK_POLL.respondRealMaxConcurrent = 2，DATA §16.4）', () => {
  test('真实信号回应后同时只快查 2 条：最早的被挤掉，交给 15 秒兜底轮询', async ({ page }) => {
    await openAsNewVisitor(page)
    await page.getByRole('tab', { name: '咖啡' }).click()
    const ids = ['qp-1', 'qp-2', 'qp-3']
    await storeCall(page, 'seed', {
      visitors: [
        ...ids.map((id) => ({ id: `${id}-owner`, name: `快查发起人${id.slice(-1)}`, ageConfirmedAt: adult() })),
      ],
      signals: ids.map((id) => ({
        id, visitorId: `${id}-owner`, slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: `快查地标${id.slice(-1)}`, note: `快查${id.slice(-1)}`, need: 1, ttlMinutes: 60,
      })),
    })
    await poke(page)
    for (const id of ids) {
      const row = page.locator(`article[data-signal-id="${id}"]`)
      await row.getByTestId('join-button').click()
      await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
    }
    const me = await myId(page)
    const acceptAsOwner = async (id: string) => {
      const list = await storeCall<{ id: string; responder: { id: string } }[]>(page, 'listResponses', `${id}-owner`, id)
      await storeCall(page, 'accept', `${id}-owner`, list.find((x) => x.responder.id === me)!.id)
    }
    const accepted = (id: string) => page.locator(`article[data-signal-id="${id}"]`).getByTestId('my-response')
    const acceptedToasts = toasts(page).filter({ hasText: '对方同意了' })
    // 先只同意被挤掉的第 1 条（数据层动作，不触发页面刷新）：快查已不盯它，快查整整一轮（5 秒）后仍没有提示；
    // 此时距页面加载不到 15 秒，兜底轮询还没轮到。注意不能同时同意别的：别的快查有结果会让附近页补查列表，顺带发现第 1 条
    await acceptAsOwner('qp-1')
    await page.waitForTimeout(QUICK_POLL.respondRealMs + 1500)
    await expect(acceptedToasts).toHaveCount(0)
    await expect(accepted('qp-1')).toHaveAttribute('data-status', 'pending')
    // 同意仍在快查名单里的第 3 条：一个间隔内就有提示，不用等兜底轮询
    await acceptAsOwner('qp-3')
    // 第 3 条的结果会让附近页补查列表，第 1 条随之一并补上，所以是两条提示、两行都变「已同意」
    await expect(acceptedToasts).toHaveCount(2, { timeout: QUICK_POLL.respondRealMs + 2000 })
    await expect(accepted('qp-3')).toHaveAttribute('data-status', 'accepted')
    await expect(accepted('qp-1')).toHaveAttribute('data-status', 'accepted')
  })
})
