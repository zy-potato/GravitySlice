/**
 * M1 复测补充（2026-11-07）：pending 定位提示、?simulate=error 只内联不弹 toast（D-3）、
 * 本机存储篡改容错（L-1 gs.origin / L-2 gs.visitorId）、键盘进入后焦点、半径控件命中区与选中块不脱位（F-1 回归）。
 */
import type { Page } from '@playwright/test'

import { seedFromOrigin } from '@/demo'
import { snapToGrid } from '@/lib/grid'
import { DEFAULT_PLACE } from '@/lib/location'
import {
  assertPrivacy,
  delayGeolocation,
  demoRows,
  enter,
  expect,
  grantGeolocation,
  locationButton,
  notice,
  readLocalStorage,
  rows,
  shot,
  test,
  toasts,
  wide,
  railDemo,
  pickPlace,
  ageCheckbox,
} from './helpers'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const errorState = (page: Page) => page.getByText('附近的信号没加载出来')

/** 先以正常新访客进入，拿到合法 visitorId，再改存储并刷新 */
async function enterThenTamper(page: Page, patch: Record<string, string | null>) {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await page.evaluate((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    }
  }, patch)
  await page.reload()
}

test.describe('pending 提示（权限弹窗挂着、还没有原点）', () => {
  test('点「进入」立即出现「浏览器在问…」，可直接选地标跳过等待，迟到结果被丢弃', async ({ page, context }, testInfo) => {
    await grantGeolocation(context)
    await delayGeolocation(context, 6000, 'granted')
    const clickedAt = await enter(page)

    await expect(notice(page)).toContainText(/^浏览器在问/, { timeout: 1500 })
    await expect(notice(page)).toContainText('上海 · 人民广场')
    expect(Date.now() - clickedAt).toBeLessThan(2000)
    await expect(rows(page)).toHaveCount(0)
    await shot(page, testInfo, 'pending-notice')

    await notice(page).getByRole('button', { name: '换个地方' }).click()
    const drawer = page.getByRole('dialog')
    await pickPlace(page, '北京', '中关村')
    await expect(drawer).toBeHidden()
    // 跳过等待：选完立即有信号，早于 4 秒兜底
    await expect(demoRows(page).first()).toBeVisible()
    expect(Date.now() - clickedAt).toBeLessThan(4000)
    await expect(locationButton(page)).toHaveAccessibleName(/北京 · 中关村/)
    await expect(notice(page)).toHaveCount(0)

    // 4 秒兜底与 6 秒迟到结果都过去后：不出现 waiting 提示、不切换、不弹 toast
    const waitMore = clickedAt + 8000 - Date.now()
    if (waitMore > 0) await page.waitForTimeout(waitMore)
    await expect(notice(page)).toHaveCount(0)
    await expect(page.getByText('已切换到你附近')).toHaveCount(0)
    await expect(locationButton(page)).toHaveAccessibleName(/北京 · 中关村/)
    expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toEqual({ placeId: 'bj-zhongguancun' })
    await assertPrivacy(page)
  })

  test('不处理弹窗：pending → 4 秒后 waiting（不同文案），期间都有「换个地方」', async ({ page, context }) => {
    await delayGeolocation(context, 20_000, 'denied')
    await enter(page)
    await expect(notice(page)).toContainText(/^浏览器在问/, { timeout: 1500 })
    await expect(notice(page).getByRole('button', { name: '换个地方' })).toBeVisible()
    await expect(notice(page)).toContainText('还在等定位授权', { timeout: 6000 })
    await expect(notice(page)).not.toContainText('浏览器在问')
    await expect(notice(page).getByRole('button', { name: '换个地方' })).toBeVisible()
    await expect(demoRows(page).first()).toBeVisible()
  })
})

test('D-3：?simulate=error 只显示内联错误，不弹 toast；重试仍不弹', async ({ page }, testInfo) => {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  // 先完成登录，再带 ?simulate=error 进入，避免登录成功欢迎 toast 与本用例的「加载报错不弹 toast」断言竞态
  await page.goto('/?simulate=error')
  await expect(errorState(page)).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  await page.waitForTimeout(800)
  await expect(toasts(page)).toHaveCount(0)
  await shot(page, testInfo, 'simulate-error')

  await page.getByRole('button', { name: '重试' }).click()
  await expect(errorState(page)).toBeVisible()
  await page.waitForTimeout(800)
  await expect(toasts(page)).toHaveCount(0)
  // 切片/半径变化触发的查询失败同样不弹
  await page.getByRole('tab', { name: '咖啡' }).click()
  await page.waitForTimeout(500)
  await expect(toasts(page)).toHaveCount(0)
})

test.describe('L-1 gs.origin 篡改容错', () => {
  test('越界坐标被删除并回落默认地标', async ({ page }) => {
    await enterThenTamper(page, { 'gs.origin': JSON.stringify({ lat: 999, lng: 121.47, snapped: true }) })
    await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
    await expect(locationButton(page)).toHaveAccessibleName(new RegExp(DEFAULT_PLACE.name))
    expect((await readLocalStorage(page))['gs.origin']).toBeUndefined()
    await expect(errorState(page)).toHaveCount(0)
  })

  test('形状不对 / 未知 placeId / 非 JSON：回落默认地标，界面正常', async ({ page }) => {
    for (const bad of ['{"lat":"31","lng":121,"snapped":true}', '{"placeId":"nowhere"}', 'not-json', '[]', 'null']) {
      await page.goto('/')
      const hasProfile = await page.evaluate((value) => {
        if (!localStorage.getItem('gs.visitorId')) localStorage.setItem('gs.visitorId', crypto.randomUUID())
        localStorage.setItem('gs.origin', value)
        return Boolean(localStorage.getItem('gs.profile'))
      }, bad)
      await page.reload()
      // M2-1：第一轮没有合法 gs.profile，等待懒加载 Welcome 首屏挂载后勾选年满 18 岁进入；之后已是回访者，直接进入
      if (!hasProfile) {
        await expect(ageCheckbox(page)).toBeVisible()
        await ageCheckbox(page).check()
        await page.getByTestId('login-demo-account').click()
      }
      await expect(demoRows(page).first(), bad).toBeVisible({ timeout: 10_000 })
      await expect(locationButton(page), bad).toHaveAccessibleName(new RegExp(DEFAULT_PLACE.name))
      await expect(errorState(page), bad).toHaveCount(0)
    }
  })

  test('非网格坐标被吸附后写回（存储里只留 200m 网格不动点）', async ({ page }) => {
    await enterThenTamper(page, { 'gs.origin': JSON.stringify({ lat: 31.23456, lng: 121.47891, snapped: true }) })
    await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
    await expect(locationButton(page)).toHaveAccessibleName(/上次定位附近/)
    const stored = JSON.parse((await readLocalStorage(page))['gs.origin']!) as { lat: number; lng: number }
    expect(stored).toEqual({ ...snapToGrid(31.23456, 121.47891, 200), snapped: true })
    await assertPrivacy(page)
  })
})

test.describe('L-2 gs.visitorId 篡改容错', () => {
  const defaultGrid = snapToGrid(DEFAULT_PLACE.lat, DEFAULT_PLACE.lng, 200)
  // 与默认地标下演示访客 id 完全相同的值（最容易被清理演示数据时误删）
  const collidingDemoId = `demo-v-${seedFromOrigin(defaultGrid).toString(36)}-0`

  for (const badId of ['demo-v-abc-0', collidingDemoId, 'hello', '   ']) {
    test(`gs.visitorId=${JSON.stringify(badId)} 被换成新 UUID，关/开演示后无错误态`, async ({ page }) => {
      await page.goto('/')
      await page.evaluate((id) => {
        localStorage.setItem('gs.visitorId', id)
        localStorage.setItem('gs.origin', JSON.stringify({ placeId: 'sh-peoples-square' }))
      }, badId)
      await page.reload()

      // M2-1：只有 gs.visitorId、没有 gs.profile 不算回访者 → 出首屏，勾选后进入；非法 id 被换成新 UUID
      await ageCheckbox(page).check()
      await page.getByTestId('login-demo-account').click()
      await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
      const id = (await readLocalStorage(page))['gs.visitorId']!
      expect(id).toMatch(UUID)
      expect(id).not.toBe(badId)

      const demoSwitch = page.getByRole('switch', { name: '显示演示信号' })
      for (let i = 0; i < 2; i += 1) {
        await demoSwitch.click()
        await expect(rows(page)).toHaveCount(0)
        await expect(errorState(page)).toHaveCount(0)
        await demoSwitch.click()
        await expect(demoRows(page).first()).toBeVisible()
        await expect(errorState(page)).toHaveCount(0)
      }
      // 换地标（重新生成演示数据）后仍正常
      await locationButton(page).click()
      await pickPlace(page, '上海', '陆家嘴')
      await expect(demoRows(page).first()).toBeVisible()
      await expect(errorState(page)).toHaveCount(0)
      await expect(toasts(page)).toHaveCount(0)
      // 刷新后 id 稳定
      await page.reload()
      await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
      expect((await readLocalStorage(page))['gs.visitorId']).toBe(id)
    })
  }
})

test('键盘：聚焦「进入」按 Enter，进入广场后焦点落在 h1', async ({ page }) => {
  await page.goto('/')
  await ageCheckbox(page).check()
  await page.getByTestId('login-demo-account').focus()
  await page.keyboard.press('Enter')
  const h1 = page.getByRole('heading', { level: 1, name: '附近' })
  await expect(h1).toBeFocused()
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  // 焦点落在标题后 Tab 继续进入页面控件（记录落点，供报告核对）
  await page.keyboard.press('Tab')
  const next = await page.evaluate(() => {
    const el = document.activeElement
    return el ? `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 20) ?? ''}` : 'none'
  })
  console.log(`[keyboard][${test.info().project.name}] Tab after h1 -> ${next}`)
  // chromium 1280：位置按钮已挪到右栏，下一个是切片 tab「下楼放风」；WebKit 默认 Tab 只走表单控件与显式 tabindex 的元素（Safari 系统偏好），
  // 会跳过普通 button，落到 tabIndex=0 的当前切片 tab。两者都是标题之后的第一个页面控件。
  await expect(page.getByRole('tab', { name: '下楼放风' })).toBeFocused()
})

test.describe('半径控件', () => {
  test('每个半径按钮高度 ≥44px，整组可点区域 ≥44px', async ({ page }) => {
    await enter(page)
    await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
    const group = page.getByRole('radiogroup', { name: '搜索半径' })
    const groupBox = await group.boundingBox()
    expect(groupBox!.height).toBeGreaterThanOrEqual(44)
    for (const name of ['500m', '2km', '5km']) {
      const box = await group.getByRole('radio', { name }).boundingBox()
      expect(box!.height, name).toBeGreaterThanOrEqual(44)
      expect(box!.width, name).toBeGreaterThanOrEqual(44)
    }
  })

  test('F-1 回归：上方内容插入或移除时，选中块不脱离选中项', async ({ page }) => {
    // 拒绝定位进入：定位提示条插入会让半径控件整体下移
    await page.goto('/')
    await ageCheckbox(page).check()
    await page.getByTestId('login-demo-account').click()
    const sample = () =>
      page.evaluate(() => {
        const group = document.querySelector('[role=radiogroup]')
        const indicator = group?.querySelector(':scope > span[aria-hidden]')
        const active = group?.querySelector('[role=radio][aria-checked=true]')
        if (!group || !indicator || !active) return null
        const g = group.getBoundingClientRect()
        const i = indicator.getBoundingClientRect()
        const a = active.getBoundingClientRect()
        return { top: i.top - g.top, centerDx: i.left + i.width / 2 - (a.left + a.width / 2) }
      })
    const collect = async (ms: number) => {
      const out: { top: number; centerDx: number }[] = []
      const until = Date.now() + ms
      while (Date.now() < until) {
        const s = await sample()
        if (s) out.push(s)
        await page.waitForTimeout(30)
      }
      return out
    }
    const assertStable = (samples: { top: number; centerDx: number }[], label: string) => {
      expect(samples.length, label).toBeGreaterThanOrEqual(3)
      for (const s of samples) {
        expect(Math.abs(s.top - 2), `${label} 纵向偏移 ${s.top}`).toBeLessThanOrEqual(1)
        expect(Math.abs(s.centerDx), `${label} 横向偏移 ${s.centerDx}`).toBeLessThanOrEqual(2)
      }
    }
    assertStable(await collect(500), '进入后')
    await expect(notice(page)).toBeVisible()
    if (!wide(page)) {
      await page.getByRole('button', { name: '关闭演示模式提示' }).click()
      assertStable(await collect(400), '关闭提示条后')
    }
    // 切换半径时选中块滑到新选项（动画结束后对齐）
    await page.getByRole('radio', { name: '5km' }).click()
    await page.waitForTimeout(500)
    assertStable(await collect(300), '切到 5km 后')
  })
})

test('触控目标普查（非阻断，结果写入用例注解）', async ({ page }, testInfo) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, [role=tab], [role=radio], [role=switch], a[href]')]
      .map((el) => {
        const r = el.getBoundingClientRect()
        return { name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 20), w: r.width, h: r.height }
      })
      .filter((x) => x.w > 0 && (x.h < 44 || x.w < 44)),
  )
  testInfo.annotations.push({ type: 'touch-targets', description: JSON.stringify(small) })
  console.log(`[touch][${testInfo.project.name}] <44px: ${JSON.stringify(small)}`)
})

test('可访问树：信号卡元信息行与演示提示条的 ariaSnapshot 不含装饰分隔符「·」', async ({ page }) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  if (wide(page)) {
    expect(await railDemo(page).ariaSnapshot()).not.toContain('·')
  } else {
    const banner = page.getByRole('note', { name: '演示模式说明' })
    await expect(banner).toBeVisible()
    expect(await banner.ariaSnapshot()).not.toContain('·')
  }
  const count = await rows(page).count()
  expect(count).toBeGreaterThan(0)
  for (let i = 0; i < count; i += 1) {
    const snap = await rows(page).nth(i).ariaSnapshot()
    expect(snap, `第 ${i + 1} 行可访问树含「·」:\n${snap}`).not.toContain('·')
  }
})
