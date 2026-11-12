/**
 * M3-1 回应流转 E2E（DATA §14.5）：回应方「想加入 → 等对方同意 → 对方已同意 / 没约上 → 再举手」、
 * 发起方「n 人想加入 → 同意 / 婉拒」、失败路径、布局回归。mobile / desktop 各跑一遍（local 模式）。
 *
 * 注入方式同 plaza-extreme：dev server 下 import 页面实际加载的 /src/data/index.ts，对同一个内存 store 单例调用
 * seed / respond / accept / decline，模拟「对方」的动作；再触发 visibilitychange 让轮询立即补一次，不干等 15 秒。
 */
import type { Locator, Page } from '@playwright/test'

import { enter, expect, shot, test, toasts, wide } from './helpers'

const ORIGIN = { lat: 31.2304, lng: 121.4737 } // 拒绝定位 → 默认地标人民广场
const OWNER = { id: 'rsp-owner', name: '回应测试发起人' }

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const pinned = (page: Page) => page.getByRole('region', { name: /^我发起的「.+」信号$/ })

/** 对页面里的内存 store 调一个方法（同步），返回 JSON 化的结果 */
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

const myId = async (page: Page) => page.evaluate(() => localStorage.getItem('gs.visitorId')!)

/** 让两个 15 秒轮询（附近 + 我的信号）立刻补一次 */
const poke = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

async function seedSignal(page: Page, id: string, extra: Record<string, unknown> = {}): Promise<void> {
  await storeCall(page, 'seed', {
    visitors: [{ id: OWNER.id, name: OWNER.name }],
    signals: [
      {
        id, visitorId: OWNER.id, slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下咖啡机',
        note: '来杯美式', need: 2, ttlMinutes: 60, ...extra,
      },
    ],
  })
}

const rowOf = (page: Page, id: string): Locator => page.locator(`article[data-signal-id="${id}"]`)

async function openSeeded(page: Page, id: string, extra: Record<string, unknown> = {}): Promise<Locator> {
  await page.context().grantPermissions([])
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await page.getByRole('tab', { name: '咖啡' }).click()
  await seedSignal(page, id, extra)
  await poke(page)
  const row = rowOf(page, id)
  await expect(row).toBeVisible()
  return row
}

test.describe('回应方', () => {
  test('点「想加入」立刻显示「等对方同意」，按钮消失不可重复点；切走切片再切回仍在等待', async ({ page }, testInfo) => {
    const row = await openSeeded(page, 'rsp-1')
    const join = row.getByTestId('join-button')
    await expect(join).toHaveAccessibleName('想加入「来杯美式」')
    await join.click()
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
    await expect(row.getByTestId('my-response')).toHaveText('等对方同意')
    await expect(row.getByTestId('join-button')).toHaveCount(0)
    // 数据层只有一条回应
    const mine = await storeCall<{ myResponse: string }>(page, 'getSignal', await myId(page), 'rsp-1')
    expect(mine.myResponse).toBe('pending')
    expect(await storeCall<unknown[]>(page, 'listResponses', OWNER.id, 'rsp-1')).toHaveLength(1)
    await shot(page, testInfo, 'respond-pending')

    await page.getByRole('tab', { name: '篮球' }).click()
    await expect(rowOf(page, 'rsp-1')).toHaveCount(0)
    await page.getByRole('tab', { name: '咖啡' }).click()
    await expect(rowOf(page, 'rsp-1').getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
    await expect(rowOf(page, 'rsp-1').getByTestId('join-button')).toHaveCount(0)
  })

  test('发起人同意 → 轮询后「对方已同意」+ 轻提示；行上出现「去接头」链接（M3-2）', async ({ page }, testInfo) => {
    const row = await openSeeded(page, 'rsp-2')
    await row.getByTestId('join-button').click()
    await expect(row.getByTestId('my-response')).toHaveText('等对方同意')
    const [response] = await storeCall<{ id: string }[]>(page, 'listResponses', OWNER.id, 'rsp-2')
    await storeCall(page, 'accept', OWNER.id, response!.id)
    await poke(page)
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'accepted')
    await expect(row.getByTestId('my-response')).toContainText('对方已同意')
    await expect(toasts(page).filter({ hasText: `${OWNER.name}同意你加入了` })).toBeVisible()
    // M3-2 起：同意后有房间，回应区换成「去接头」链接
    await expect(row.getByTestId('meet-entry')).toBeVisible()
    await expect(row.getByTestId('meet-entry')).toHaveText('去接头')
    await expect(row.getByTestId('meet-entry')).toHaveAttribute('href', /^\/meet\/.+/)
    await shot(page, testInfo, 'respond-accepted')
  })

  test('发起人婉拒 → 「这次没约上」（元信息行）+「再举手」（回应区）；再举手后回到等待', async ({ page }, testInfo) => {
    const row = await openSeeded(page, 'rsp-3')
    await row.getByTestId('join-button').click()
    const [response] = await storeCall<{ id: string }[]>(page, 'listResponses', OWNER.id, 'rsp-3')
    await storeCall(page, 'decline', OWNER.id, response!.id)
    await poke(page)
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'declined')
    await expect(row.getByTestId('my-response')).toHaveText('这次没约上')
    // 婉拒文案在元信息行，不在回应区内
    await expect(row.getByTestId('join-slot').getByTestId('my-response')).toHaveCount(0)
    const again = row.getByTestId('join-button')
    await expect(again).toHaveAccessibleName('再举手「来杯美式」')
    await expect(again).toHaveText('再举手')
    await shot(page, testInfo, 'respond-declined')
    await again.click()
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
    await expect(row.getByTestId('join-button')).toHaveCount(0)
    const list = await storeCall<{ status: string }[]>(page, 'listResponses', OWNER.id, 'rsp-3')
    expect(list).toHaveLength(1)
    expect(list[0]!.status).toBe('pending')
  })

  test('回应前信号被结束：轻提示「这条信号刚刚结束了」，行消失，没有残留状态', async ({ page }) => {
    const row = await openSeeded(page, 'rsp-4')
    await storeCall(page, 'collapseSignal', OWNER.id, 'rsp-4')
    await row.getByTestId('join-button').click()
    await expect(toasts(page).filter({ hasText: '这条信号刚刚结束了' })).toBeVisible()
    await expect(rowOf(page, 'rsp-4')).toHaveCount(0)
  })
})

test.describe('发起方', () => {
  /** 自己用数据层发一条咖啡信号（等价于发起抽屉），并注入两位回应者 */
  async function ownSignalWithResponders(page: Page): Promise<string> {
    await page.context().grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await page.getByRole('tab', { name: '咖啡' }).click()
    const me = await myId(page)
    const mine = await storeCall<{ id: string }>(page, 'emitSignal', me, {
      slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下大堂', note: '拼单咖啡', need: 2, ttlMinutes: 60,
    })
    await storeCall(page, 'seed', { visitors: [{ id: 'rr-a', name: '路人甲', ageConfirmedAt: new Date().toISOString() }, { id: 'rr-b', name: '路人乙', ageConfirmedAt: new Date().toISOString() }] })
    await poke(page)
    await expect(pinned(page).getByTestId('my-signal-status')).toHaveText('等附近的人回应')
    await expect(pinned(page).getByTestId('responders')).toHaveCount(0)
    await storeCall(page, 'respond', 'rr-a', mine.id)
    await storeCall(page, 'respond', 'rr-b', mine.id)
    await poke(page)
    return mine.id
  }

  test('2 人等你回复 → 列表；同意一个、婉拒一个，行状态正确，只有已同意的行有「去接头」；「我的」页一致', async ({ page }, testInfo) => {
    await ownSignalWithResponders(page)
    const card = pinned(page)
    await expect(card.getByTestId('my-signal-status')).toHaveText('2 人等你回复')
    const list = card.getByRole('region', { name: '想加入的人' })
    await expect(list.getByTestId('responder')).toHaveCount(2)
    await expect(list.getByTestId('responder').nth(0)).toContainText('路人甲')
    await expect(list.getByTestId('responder').nth(1)).toContainText('路人乙')
    if (wide(page)) await expect(page.getByTestId('rail-response-count')).toHaveText('2 人等你回复')
    await shot(page, testInfo, 'owner-two-responders')

    await card.getByRole('button', { name: '同意「路人甲」加入' }).click()
    const rowA = list.getByTestId('responder').filter({ hasText: '路人甲' })
    await expect(rowA).toHaveAttribute('data-status', 'accepted')
    await expect(rowA.getByTestId('responder-status')).toHaveText('已同意')
    await card.getByRole('button', { name: '婉拒「路人乙」' }).click()
    const rowB = list.getByTestId('responder').filter({ hasText: '路人乙' })
    await expect(rowB).toHaveAttribute('data-status', 'declined')
    await expect(rowB.getByTestId('responder-status')).toHaveText('已婉拒')
    // 处理后不再有同意/婉拒按钮，也没有房间入口；状态变了行不挪位置
    await expect(card.getByRole('button', { name: /^(同意|婉拒)「/ })).toHaveCount(0)
    await expect(card.getByRole('button', { name: /房间|接头|进入/ })).toHaveCount(0)
    await expect(list.getByTestId('responder').nth(0)).toContainText('路人甲')
    // 婉拒不计入人数
    await expect(card.getByTestId('my-signal-status')).toHaveText('已同意 1 人')
    if (wide(page)) await expect(page.getByTestId('rail-response-count')).toHaveText('已同意 1 人')
    await shot(page, testInfo, 'owner-handled')

    // 「我的」页一致
    await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    const mineCard = page.locator('article[data-signal-id]').filter({ hasText: '拼单咖啡' }).first()
    await expect(mineCard.getByTestId('my-signal-status')).toHaveText('已同意 1 人')
    await expect(mineCard.getByTestId('responder')).toHaveCount(2)
    await expect(mineCard.getByTestId('responder').filter({ hasText: '路人甲' })).toHaveAttribute('data-status', 'accepted')
    await expect(mineCard.getByTestId('responder').filter({ hasText: '路人乙' })).toHaveAttribute('data-status', 'declined')
  })

  test('同意前信号已结束：轻提示「信号已结束，无法再同意加入」，行状态不被乐观改成已同意', async ({ page }) => {
    const id = await ownSignalWithResponders(page)
    const card = pinned(page)
    await expect(card.getByTestId('responder')).toHaveCount(2)
    // 在不触发轮询的情况下结束信号，再点同意
    await storeCall(page, 'collapseSignal', await myId(page), id)
    await card.getByRole('button', { name: '同意「路人甲」加入' }).click()
    await expect(toasts(page).filter({ hasText: '信号已结束，无法再同意加入' })).toBeVisible()
    // 行状态没有被乐观改成「已同意」
    await expect(page.locator('[data-testid="responder"][data-status="accepted"]')).toHaveCount(0)
  })
})

test('回归：附近列表加了按钮后行高在合理范围，页面无横向滚动，演示行同样有回应区', async ({ page }, testInfo) => {
  await page.context().grantPermissions([])
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const first = page.locator('#nearby-panel li').first()
  await expect(first).toBeVisible()
  await expect(first.getByTestId('join-slot')).toBeVisible()
  const heights = await page.locator('#nearby-panel li').evaluateAll((items) => items.map((li) => li.getBoundingClientRect().height))
  for (const h of heights) expect(h, '行高').toBeLessThan(140)
  const layout = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
  expect(layout.s).toBeLessThanOrEqual(layout.c)
  await shot(page, testInfo, 'respond-list-layout')
})

test('回归：375 宽度、长地标 + 演示徽章，未举手 / 等待 / 婉拒 / 再举手四种状态行高一致，回应区宽度恒定', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.context().grantPermissions([])
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await page.getByRole('tab', { name: '咖啡' }).click()
  await seedSignal(page, 'rsp-h', {
    isDemo: true,
    placeLabel: '上海市黄浦区人民大道两百号人民广场地铁站十四号口旁边那家店',
    note: '下班之后想找个人一起去楼下那家新开的咖啡店坐一坐聊聊天',
  })
  await poke(page)
  const row = rowOf(page, 'rsp-h')
  await expect(row).toBeVisible()
  const measure = async () => ({
    h: Math.round((await row.boundingBox())!.height),
    w: Math.round((await row.getByTestId('join-slot').boundingBox())!.width),
  })
  const states: { h: number; w: number }[] = [await measure()]
  await row.getByTestId('join-button').click()
  await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
  states.push(await measure())
  const [response] = await storeCall<{ id: string }[]>(page, 'listResponses', OWNER.id, 'rsp-h')
  await storeCall(page, 'decline', OWNER.id, response!.id)
  await poke(page)
  await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'declined')
  states.push(await measure())
  await row.getByTestId('join-button').click()
  await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
  states.push(await measure())
  expect(new Set(states.map((x) => x.h)).size, `四种状态行高：${JSON.stringify(states)}`).toBe(1)
  expect(new Set(states.map((x) => x.w)).size, `回应区宽度：${JSON.stringify(states)}`).toBe(1)
  const layout = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
  expect(layout.s).toBeLessThanOrEqual(layout.c)
})
