/**
 * M2-1 访客身份 E2E（DATA §11.2、§11.6）：18 岁勾选门槛、进入后的代号与头像、刷新保留、旧版本地数据迁移、进入轻提示。
 * 375（webkit）与 1280（chromium）两个项目各跑一遍。
 */
import { ageCheckbox, expect, readLocalStorage, rows, shot, test, toasts, wide } from './helpers'

const OLD_ID = '3f2b8c1e-5d4a-4b6c-8a9d-0e1f2a3b4c5d'
const enterButton = (page: import('@playwright/test').Page) => page.getByTestId('login-demo-account')
const identityToast = (page: import('@playwright/test').Page) => toasts(page).filter({ hasText: '已登录：' })
const meSection = (page: import('@playwright/test').Page) => page.locator('section[aria-label="我的代号"]')
const railIdentity = (page: import('@playwright/test').Page) => page.getByRole('link', { name: /^我的代号：/ })

async function openMe(page: import('@playwright/test').Page) {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(meSection(page)).toBeVisible()
}

async function codename(page: import('@playwright/test').Page): Promise<string> {
  const text = (await meSection(page).locator('p').first().textContent()) ?? ''
  return text.trim()
}

test.describe('18 岁勾选门槛', () => {
  test('未勾选点「进入」：停在首屏、出现提示、焦点落在勾选框、不写任何身份数据', async ({ page }, testInfo) => {
    await page.goto('/')
    await expect(ageCheckbox(page)).not.toBeChecked()
    await expect(page.getByText('年满 18 岁才能使用，请先勾选')).toHaveCount(0)

    await enterButton(page).click()
    await expect(page.getByText('年满 18 岁才能使用，请先勾选')).toBeVisible()
    await expect(ageCheckbox(page)).toBeFocused()
    await expect(ageCheckbox(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(enterButton(page)).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await expect(identityToast(page)).toHaveCount(0)
    const ls = await readLocalStorage(page)
    expect(ls['gs.profile']).toBeUndefined()
    expect(ls['gs.visitorId']).toBeUndefined()
    expect(ls['gs.visitorKey']).toBeUndefined()
    await shot(page, testInfo, 'm2-1-age-hint')

    // 勾选后提示消失，再点进入才进入
    await ageCheckbox(page).check()
    await expect(page.getByText('年满 18 岁才能使用，请先勾选')).toHaveCount(0)
    await enterButton(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('键盘：未勾选时按 Enter 触发「进入」同样被拦下并把焦点交给勾选框；空格勾选后可进入', async ({ page }) => {
    await page.goto('/')
    await enterButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(ageCheckbox(page)).toBeFocused()
    await expect(page.getByText('年满 18 岁才能使用，请先勾选')).toBeVisible()
    await page.keyboard.press('Space')
    await expect(ageCheckbox(page)).toBeChecked()
    await enterButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })
})

test.describe('进入后的身份', () => {
  test('勾选进入：「我的」页显示代号与头像；电脑宽度左栏有「我的代号：」链接；本机写入 id / 密钥 / profile', async ({ page }, testInfo) => {
    await page.goto('/')
    await ageCheckbox(page).check()
    await enterButton(page).click()
    await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })

    await openMe(page)
    const name = await codename(page)
    expect(name.length).toBeGreaterThan(0)
    expect([...name].length).toBeLessThanOrEqual(20)
    await expect(meSection(page).locator('svg').first()).toBeVisible()

    if (wide(page)) {
      const link = railIdentity(page)
      await expect(link).toBeVisible()
      await expect(link).toHaveAccessibleName(new RegExp(`^我的代号：${name}`))
    } else {
      // 手机宽度没有左栏身份条
      await expect(railIdentity(page)).toBeHidden()
    }
    // 导航「我的」项里是头像（svg），不是通用图标之外的文字替代
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().locator('svg').first()).toBeVisible()

    const ls = await readLocalStorage(page)
    expect(ls['gs.visitorId']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(ls['gs.visitorKey']).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const profile = JSON.parse(ls['gs.profile']!) as Record<string, string>
    expect(Object.keys(profile).sort()).toEqual(['ageConfirmedAt', 'avatarSeed', 'name'])
    expect(profile.name).toBe(name)
    expect(profile.avatarSeed).toMatch(/^[a-z0-9]{8}$/)
    expect(Number.isNaN(Date.parse(profile.ageConfirmedAt!))).toBe(false)
    // 密钥只在本机存储里：不出现在 DOM、URL
    const html = await page.content()
    expect(html).not.toContain(ls['gs.visitorKey']!)
    expect(page.url()).not.toContain(ls['gs.visitorKey']!)
    await shot(page, testInfo, 'm2-1-me-identity')
  })

  test('刷新后代号与头像（gs.profile）不变，直接进入、不再出首屏、不再弹进入提示', async ({ page }) => {
    await page.goto('/')
    await ageCheckbox(page).check()
    await enterButton(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openMe(page)
    const name = await codename(page)
    const before = await readLocalStorage(page)

    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(enterButton(page)).toHaveCount(0)
    await expect(ageCheckbox(page)).toHaveCount(0)
    await expect(meSection(page)).toBeVisible()
    expect(await codename(page)).toBe(name)
    if (wide(page)) await expect(railIdentity(page)).toHaveAccessibleName(new RegExp(`^我的代号：${name}`))
    await page.waitForTimeout(600)
    await expect(identityToast(page)).toHaveCount(0)

    const after = await readLocalStorage(page)
    expect(after['gs.profile']).toBe(before['gs.profile'])
    expect(after['gs.visitorId']).toBe(before['gs.visitorId'])
    expect(after['gs.visitorKey']).toBe(before['gs.visitorKey'])

    // 再刷新一次仍然一致（幂等重建）
    await page.reload()
    await expect(meSection(page)).toBeVisible()
    expect(await codename(page)).toBe(name)
  })

  test('进入轻提示 welcome-identity 只在首次进入出现，且代号与「我的」页一致', async ({ page }) => {
    await page.goto('/')
    await ageCheckbox(page).check()
    await enterButton(page).click()
    const toast = identityToast(page)
    await expect(toast).toHaveCount(1, { timeout: 5000 })
    const shown = (await toast.textContent()) ?? ''
    await openMe(page)
    const name = await codename(page)
    expect(shown).toContain(`已登录：${name}`)
    // 同一次进入只有一条（固定 id，不叠加）
    await expect(identityToast(page)).toHaveCount(1)
    // 过一会儿自动消失
    await expect(identityToast(page)).toHaveCount(0, { timeout: 8000 })
    // 回访不再出现
    await page.reload()
    await page.waitForTimeout(800)
    await expect(identityToast(page)).toHaveCount(0)
  })
})

test.describe('本机数据迁移与损坏', () => {
  test('只有旧 gs.visitorId（无密钥、无 profile）：出首屏，进入后 id 与密钥一起换新并补齐 profile', async ({ page }) => {
    await page.addInitScript((id) => {
      if (!localStorage.getItem('gs.visitorId')) localStorage.setItem('gs.visitorId', id)
    }, OLD_ID)
    await page.goto('/')
    await expect(enterButton(page)).toBeVisible()
    await expect(ageCheckbox(page)).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    expect((await readLocalStorage(page))['gs.visitorId']).toBe(OLD_ID)

    await ageCheckbox(page).check()
    await enterButton(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const ls = await readLocalStorage(page)
    expect(ls['gs.visitorId']).toMatch(/^[0-9a-f-]{36}$/)
    expect(ls['gs.visitorId']).not.toBe(OLD_ID)
    expect(ls['gs.visitorKey']).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(JSON.parse(ls['gs.profile']!).avatarSeed).toMatch(/^[a-z0-9]{8}$/)
    await expect(identityToast(page)).toHaveCount(1)

    // 之后刷新直接进入，id 稳定
    await page.reload()
    await expect(enterButton(page)).toHaveCount(0)
    expect((await readLocalStorage(page))['gs.visitorId']).toBe(ls['gs.visitorId'])
  })

  test('合法 id + 非法密钥：进入后 id 与密钥都换新，不把旧 id 配新密钥（§11.2 第 2 步）', async ({ page }) => {
    await page.addInitScript((id) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('gs.visitorId', id)
      localStorage.setItem('gs.visitorKey', 'too-short')
    }, OLD_ID)
    await page.goto('/')
    await expect(enterButton(page)).toBeVisible()
    await ageCheckbox(page).check()
    await enterButton(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const ls = await readLocalStorage(page)
    expect(ls['gs.visitorKey']).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(ls['gs.visitorId']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(ls['gs.visitorId']).not.toBe(OLD_ID)
    expect(ls['gs.profile']).toBeTruthy()
  })

  test('残留旧 id + 密钥（无已注册账号记录）：仍需经 /login 登录，登录后签发正式账号身份', async ({ page }) => {
    const KEY = 'A'.repeat(43)
    await page.addInitScript(
      ([id, key]) => {
        if (sessionStorage.getItem('seeded')) return
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem('gs.visitorId', id!)
        localStorage.setItem('gs.visitorKey', key!)
      },
      [OLD_ID, KEY],
    )
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await ageCheckbox(page).check()
    await enterButton(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const ls = await readLocalStorage(page)
    expect(ls['gs.visitorId']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(ls['gs.visitorKey']).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(ls['gs.profile']).toBeTruthy()
  })

  const CORRUPT: [string, string][] = [
    ['代号超长（21 字）', JSON.stringify({ name: '一'.repeat(21), avatarSeed: 'ab12cd34', ageConfirmedAt: '2026-11-09T04:00:00.000Z' })],
    ['头像种子非法', JSON.stringify({ name: '甲', avatarSeed: 'BAD', ageConfirmedAt: '2026-11-09T04:00:00.000Z' })],
    ['确认时间不是日期', JSON.stringify({ name: '甲', avatarSeed: 'ab12cd34', ageConfirmedAt: 'yesterday' })],
    ['非 JSON', '{not json'],
  ]
  for (const [label, raw] of CORRUPT) {
    test(`gs.profile 损坏（${label}）视为没有：出首屏，进入后覆盖为合法值，id 与密钥换新`, async ({ page }) => {
      await page.addInitScript(
        ([id, value]) => {
          if (sessionStorage.getItem('seeded')) return
          sessionStorage.setItem('seeded', '1')
          localStorage.setItem('gs.visitorId', id!)
          localStorage.setItem('gs.profile', value!)
        },
        [OLD_ID, raw],
      )
      await page.goto('/')
      await expect(enterButton(page)).toBeVisible()
      await ageCheckbox(page).check()
      await enterButton(page).click()
      await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
      const ls = await readLocalStorage(page)
      const profile = JSON.parse(ls['gs.profile']!) as { name: string; avatarSeed: string }
      expect([...profile.name].length).toBeLessThanOrEqual(20)
      expect(profile.avatarSeed).toMatch(/^[a-z0-9]{8}$/)
      expect(ls['gs.visitorId']).not.toBe(OLD_ID) // 无密钥 → id 与密钥一起换新
      expect(ls['gs.visitorKey']).toMatch(/^[A-Za-z0-9_-]{43}$/)
    })
  }
})
