/**
 * M2-2 发起信号与「我的」：三步发起上墙、换发出位置、每切片 1 条与共 3 条上限、敏感词内联提示、
 * 结束、右栏「我的当前信号」、我的页改代号与「我发起的」、隐私。mobile / desktop 各跑一遍。
 * 注：local 模式内存 store 刷新即清空，刷新后只断言代号不变，不断言本人信号保留（负责人决定）。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, enterAsRegistered, expect, openEmitSignal, pickPlace, shot, test, wide } from './helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const drawer = (page: Page) => page.getByRole('dialog')
const pinned = (page: Page) => page.getByRole('region', { name: /^我发起的「.+」信号$/ })
const liveTab = (page: Page) => page.getByTestId('me-signals-tab-live')

/** V1.1-6b：编辑资料搬到主页。从「我的」点名片卡下的「我的主页」进 /u/…，再点「编辑资料」 */
async function openEditSheetFromMe(page: Page): Promise<Locator> {
  await page.getByTestId('me-open-profile').click()
  await expect(page.getByTestId('user-profile')).toBeVisible()
  await page.getByTestId('profile-edit-btn').click()
  const sheet = page.getByTestId('profile-edit-sheet')
  await expect(sheet).toBeVisible()
  return sheet
}

/** V1.3-3：「发起」先出双选面板，再选「发起信号」 */
async function openEmit(page: Page): Promise<Locator> {
  await openEmitSignal(page)
  const d = drawer(page)
  await expect(d).toBeVisible()
  return d
}

/** 三步发一条。slice 为话题名；返回时抽屉已关闭 */
async function emit(
  page: Page,
  slice: string,
  opts: { note?: string; label?: string; ttl?: string; place?: [city: string, short: string] } = {},
): Promise<void> {
  const d = await openEmit(page)
  await d.getByRole('list', { name: '话题' }).getByRole('button', { name: new RegExp(`^${slice}`) }).click()
  await d.getByRole('textbox', { name: /^说一句/ }).fill(opts.note ?? `${slice}一起`)
  await d.getByRole('textbox', { name: /^约在哪/ }).fill(opts.label ?? '楼下大堂')
  if (opts.place) {
    await d.getByRole('button', { name: /^发出位置：/ }).click()
    await pickPlace(page, opts.place[0], opts.place[1])
    await expect(d.getByRole('button', { name: new RegExp(`^发出位置：.*${opts.place[1]}`) })).toBeVisible()
  }
  await d.getByRole('button', { name: '下一步' }).click()
  if (opts.ttl) await d.getByRole('radio', { name: opts.ttl }).check().catch(() => d.getByText(opts.ttl!, { exact: true }).click())
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0)
}

async function mySignalsInRail(page: Page): Promise<Locator> {
  return page.getByRole('complementary', { name: '位置与玩法' }).getByRole('button', { name: /^我发起的「/ })
}

test.describe('发起抽屉', () => {
  test.beforeEach(async ({ page, context }) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('点「发起 → 发起信号」打开三步抽屉（7 个话题含「其他」）', async ({ page }, testInfo) => {
    const d = await openEmit(page)
    await expect(d.getByRole('list', { name: '话题' }).getByRole('button')).toHaveCount(7)
    await expect(d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^其他/ })).toBeVisible()
    await expect(d.getByText('发起信号，马上开放')).toHaveCount(0)
    await expect(d.getByRole('button', { name: '取消' })).toBeVisible()
    await shot(page, testInfo, 'emit-step1')
    await d.getByRole('button', { name: '取消' }).click()
    await expect(drawer(page)).toHaveCount(0)
  })

  test('三步发起上墙：附近页置顶「我发起的」卡片，不显示距离档位，附近列表不含自己', async ({ page }, testInfo) => {
    await emit(page, '咖啡', { note: '来杯美式', label: '楼下咖啡机' })
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const card = pinned(page)
    await expect(card).toBeVisible()
    await expect(card.getByText('我发起的', { exact: true })).toBeVisible()
    await expect(card.getByText('来杯美式')).toBeVisible()
    await expect(card.getByText('楼下咖啡机')).toBeVisible()
    await expect(card.getByText(/还缺 1 人/)).toBeVisible()
    await expect(card.getByText(/米|公里|km|附近 \d/)).toHaveCount(0)
    // 附近列表里没有自己的这一条
    await expect(page.locator('#nearby-panel li').filter({ hasText: '来杯美式' })).toHaveCount(0)
    await shot(page, testInfo, 'emit-pinned')
    await assertPrivacy(page)
  })

  test('换个发出位置（内置地点）再发：位置按钮更新，发出成功', async ({ page }) => {
    await emit(page, '篮球', { note: '三缺一', label: '体育场边', place: ['广州', '天河体育中心'] })
    // 发出位置与当前所看位置无关：切到篮球后仍能看到置顶卡片
    await page.getByRole('tab', { name: /篮球/ }).click().catch(() => undefined)
    await expect(page.getByText('三缺一').first()).toBeVisible()
    await assertPrivacy(page)
  })

  test('同切片第二条在第 ① 步被挡，并给出「结束」入口', async ({ page }) => {
    await emit(page, '咖啡')
    const d = await openEmit(page)
    const row = d.getByRole('list', { name: '话题' }).getByRole('button', { name: '咖啡 进行中' })
    await expect(row).toBeVisible()
    await row.click()
    await expect(d.getByText('你已有一条进行中的「咖啡」信号，结束它后再发')).toBeVisible()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toHaveCount(0)
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByText('你已有一条进行中的「咖啡」信号，结束它后再发')).toBeVisible()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toHaveCount(0)
    // 从抽屉里结束它后可以继续
    await d.getByRole('button', { name: '结束「咖啡」那条' }).click()
    // 无二次确认：直接进第 ② 步，并弹轻提示
    await expect(d.getByText('说一句，约在哪')).toBeVisible()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: '这条信号已结束' })).toBeVisible()
    await expect(d.getByText('你已有一条进行中的「咖啡」信号，结束它后再发')).toHaveCount(0)
  })

  test('默认切片：当前切片已有进行中信号时，再开抽屉默认选第一个空闲切片', async ({ page }) => {
    await emit(page, '咖啡')
    const d = await openEmit(page)
    await expect(d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^下楼放风/ })).toHaveAttribute('aria-current', 'true')
    await expect(d.getByRole('list', { name: '话题' }).getByRole('button', { name: '咖啡 进行中' })).not.toHaveAttribute('aria-current', 'true')
  })

  test('草稿保留：写一半关掉再打开，回到原步骤与内容', async ({ page }) => {
    let d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^饭搭子/ }).click()
    await d.getByRole('textbox', { name: /^说一句/ }).fill('草稿一句')
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('草稿地标')
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toHaveCount(0)
    d = await openEmit(page)
    await expect(d.getByText('说一句，约在哪')).toBeVisible()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toHaveValue('草稿一句')
    await expect(d.getByRole('textbox', { name: /^约在哪/ })).toHaveValue('草稿地标')
  })

  test('常用地标胶囊：点一下填入地标，发出后卡片显示该地标', async ({ page }) => {
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    const group = d.getByRole('group', { name: '常用地标' })
    await expect(group).toBeVisible()
    const chip = group.getByRole('button').first()
    const text = (await chip.innerText()).trim()
    await chip.click()
    await expect(d.getByRole('textbox', { name: /^约在哪/ })).toHaveValue(text)
    await d.getByRole('textbox', { name: /^说一句/ }).fill('胶囊发出')
    await d.getByRole('button', { name: '下一步' }).click()
    await d.getByRole('button', { name: '发出信号' }).click()
    await expect(drawer(page)).toHaveCount(0)
    await expect(pinned(page).getByText(text)).toBeVisible()
  })

  test('发出后焦点在置顶卡片的标题上', async ({ page }) => {
    await emit(page, '咖啡', { note: '焦点' })
    await expect(pinned(page)).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('H2')
    await expect(page.getByRole('heading', { name: /^我发起的「咖啡」信号$/ })).toBeFocused()
  })

  test('第 4 条被挡：提示「最多同时进行 3 条信号…」', async ({ page }, testInfo) => {
    await emit(page, '咖啡')
    await emit(page, '饭搭子')
    await emit(page, '开黑')
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^羽毛球/ }).click()
    await expect(d.getByText('最多同时进行 3 条信号，先结束一条再发')).toBeVisible()
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toHaveCount(0)
    await expect(d.getByRole('button', { name: /去「我的」看看/ })).toBeVisible()
    await shot(page, testInfo, 'emit-limit')
  })

  test('敏感词：一句话与地标都在第 ② 步内联提示，不进入下一步', async ({ page }) => {
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    const note = d.getByRole('textbox', { name: /^说一句/ })
    const label = d.getByRole('textbox', { name: /^约在哪/ })
    await note.fill('来赌博吗')
    await label.fill('楼下')
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByText(/一句话包含敏感词「赌博」/)).toBeVisible()
    await expect(note).toHaveAttribute('aria-invalid', 'true')
    await expect(d.getByRole('button', { name: '发出信号' })).toHaveCount(0)
    await note.fill('来一杯')
    await label.fill('赌博街口')
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByText(/地标包含敏感词「赌博」/)).toBeVisible()
    await expect(label).toHaveAttribute('aria-invalid', 'true')
    await expect(d.getByRole('button', { name: '发出信号' })).toHaveCount(0)
    // 改掉后通过
    await label.fill('街口')
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByRole('button', { name: '发出信号' })).toBeVisible()
  })

  test('地标留空与超长在第 ② 步被挡', async ({ page }) => {
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByText('请填写一个模糊地标')).toBeVisible()
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('长'.repeat(31))
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByText(/地标不能超过 30 字/)).toBeVisible()
  })

  test('步进器：少一人 / 多一人影响卡片上的「还缺 N 人」', async ({ page }) => {
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    await d.getByRole('textbox', { name: /^说一句/ }).fill('多约几个')
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下')
    await d.getByRole('button', { name: '下一步' }).click()
    await d.getByRole('button', { name: '多一人' }).click()
    await d.getByRole('button', { name: '多一人' }).click()
    await d.getByRole('button', { name: '发出信号' }).click()
    await expect(pinned(page).getByText(/还缺 3 人/)).toBeVisible()
  })

  test('结束：先点「结束」再「先不」保留，「确定结束」后卡片消失，该切片可再发', async ({ page }) => {
    await emit(page, '咖啡', { note: '第一条' })
    const card = pinned(page)
    await card.getByRole('button', { name: '结束这条「咖啡」信号' }).click()
    await expect(card.getByText('结束后附近的人就看不到了')).toBeVisible()
    await card.getByRole('button', { name: '先不' }).click()
    await expect(card.getByRole('button', { name: '结束这条「咖啡」信号' })).toBeVisible()
    await card.getByRole('button', { name: '结束这条「咖啡」信号' }).click()
    await card.getByRole('button', { name: '确定结束' }).click()
    await expect(pinned(page)).toHaveCount(0)
    // 再发同切片成功
    await emit(page, '咖啡', { note: '第二条' })
    await expect(pinned(page).getByText('第二条')).toBeVisible()
  })

  test('电脑右栏「我的当前信号」随发出与结束更新条数', async ({ page }) => {
    test.skip(!wide(page), '右栏仅在 ≥1024 显示')
    const rail = page.getByRole('complementary', { name: '位置与玩法' })
    await expect(rail.getByText('还没有发出信号')).toBeVisible()
    await emit(page, '咖啡', { note: '甲' })
    await expect(await mySignalsInRail(page)).toHaveCount(1)
    await expect(rail.getByText('进行中 1 / 3 条')).toBeVisible()
    await emit(page, '饭搭子', { note: '乙' })
    await emit(page, '开黑', { note: '丙' })
    await expect(await mySignalsInRail(page)).toHaveCount(3)
    await expect(rail.getByText('进行中 3 / 3 条')).toBeVisible()
    // 点一行回到该切片，置顶卡片里结束
    await rail.getByRole('button', { name: /^我发起的「饭搭子」/ }).click()
    await pinned(page).getByRole('button', { name: '结束这条「饭搭子」信号' }).click()
    await pinned(page).getByRole('button', { name: '确定结束' }).click()
    await expect(await mySignalsInRail(page)).toHaveCount(2)
    await expect(rail.getByText('进行中 2 / 3 条')).toBeVisible()
  })
})

test.describe('我的页', () => {
  test.beforeEach(async ({ page }) => {
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
  })

  test('空状态：没有发起过信号', async ({ page }) => {
    await expect(page.getByText('还没有发起过信号')).toBeVisible()
    await expect(liveTab(page)).toHaveText('进行中 0')
    await expect(page.getByTestId('me-signals-tab-history')).toHaveText('历史信号 0')
    await expect(page.getByTestId('me-signals-live-empty')).toBeVisible()
  })

  test('改代号：敏感词、空、超长内联报错并保留输入框；改名成功后主页与身份卡更新', async ({ page }, testInfo) => {
    const card = page.getByRole('region', { name: '我的代号' })
    await expect(card.getByTestId('me-edit-profile')).toHaveCount(0)
    const sheet = await openEditSheetFromMe(page)
    const input = sheet.getByTestId('profile-name-input')
    const save = sheet.getByTestId('profile-save-button')

    await input.fill('赌博大王')
    await save.click()
    await expect(sheet.getByRole('alert')).toHaveText('昵称包含敏感词「赌博」，请修改后重试')
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(input).toBeFocused()

    // V1.4-1：超长与空值实时内联提示且顶栏「保存」置灰
    await input.fill('字'.repeat(21))
    await expect(sheet.getByRole('alert')).toHaveText('昵称不能超过 20 字')
    await expect(save).toBeDisabled()

    await input.fill('   ')
    await expect(sheet.getByRole('alert')).toHaveText('昵称不能为空')
    await expect(save).toBeDisabled()

    await input.fill('夜跑的阿鲸')
    await save.click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByTestId('profile-name')).toHaveText('夜跑的阿鲸')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: '资料已保存' })).toBeVisible()
    const profile = await page.evaluate(() => JSON.parse(localStorage.getItem('gs.profile') ?? '{}') as Record<string, unknown>)
    expect(Object.keys(profile).sort()).toEqual(['ageConfirmedAt', 'avatarSeed', 'name'])
    expect(profile.name).toBe('夜跑的阿鲸')
    await shot(page, testInfo, 'me-renamed')

    // 回「我的」：身份卡同步
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(card.getByTestId('me-nickname')).toHaveText('夜跑的阿鲸')

    // 刷新后代号仍在（只断言代号；local 模式内存 store 刷新即清空，本人信号不保留）
    await page.reload()
    await expect(page.getByRole('region', { name: '我的代号' }).getByTestId('me-nickname')).toHaveText('夜跑的阿鲸')
  })

  test('改代号：取消 / Esc 不改名', async ({ page }) => {
    const card = page.getByRole('region', { name: '我的代号' })
    const before = (await card.getByTestId('me-nickname').innerText()).trim()
    const sheet = await openEditSheetFromMe(page)
    const profileName = page.getByTestId('profile-name')
    // V1.4-1：已改动未保存时点取消 / Esc 弹未保存确认，确认放弃后不改名
    await sheet.getByTestId('profile-name-input').fill('不会生效')
    await sheet.getByRole('button', { name: '取消' }).click()
    await expect(sheet.getByTestId('form-discard-dialog')).toBeVisible()
    await sheet.getByTestId('form-discard-confirm').click()
    await expect(sheet).toHaveCount(0)
    await expect(profileName).toHaveText(before)

    await page.getByTestId('profile-edit-btn').click()
    await expect(sheet).toBeVisible()
    await sheet.getByTestId('profile-name-input').fill('也不会生效')
    await page.keyboard.press('Escape')
    await expect(sheet.getByTestId('form-discard-dialog')).toBeVisible()
    await sheet.getByTestId('form-discard-confirm').click()
    await expect(sheet).toHaveCount(0)
    await expect(profileName).toHaveText(before)
  })

  test('「我发起的」列出进行中信号并可结束，隐私无坐标', async ({ page }, testInfo) => {
    await emit(page, '咖啡', { note: '我的页里看', label: '大厅' })
    await emit(page, '开黑', { note: '来一把', label: '宿舍楼下' })
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(liveTab(page)).toHaveText('进行中 2')
    const section = page.getByRole('region', { name: '我发起的' })
    await expect(section.getByText('我的页里看')).toBeVisible()
    await expect(section.getByText('来一把')).toBeVisible()
    await shot(page, testInfo, 'me-signals')
    await assertPrivacy(page)

    await section.getByRole('button', { name: '结束这条「咖啡」信号' }).click()
    await section.getByRole('button', { name: '确定结束' }).click()
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(page.getByTestId('me-signals-tab-history')).toHaveText('历史信号 1')
    await expect(section.getByRole('button', { name: '结束这条「咖啡」信号' })).toHaveCount(0)
    await expect(section.getByRole('button', { name: '结束这条「开黑」信号' })).toBeVisible()
    // 已结束的转为只读历史（「历史信号」分段）：有「已结束」标记，没有结束按钮
    await page.getByTestId('me-signals-tab-history').click()
    const past = section.getByText(/^已结束/)
    await expect(past).toHaveCount(1)
    await expect(section.getByTestId('me-history-signal')).toHaveCount(1)
    await expect(section.getByRole('button', { name: /^结束这条/ })).toHaveCount(0)
  })

  test('本机刷新持久化（DATA §31）：发信号后刷新，我的页与附近置顶卡片仍保留，隐私合法', async ({ page }) => {
    await emit(page, '咖啡', { note: '刷新后还在', label: '咖啡馆门口' })
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(page.getByRole('region', { name: '我发起的' }).getByText('刷新后还在')).toBeVisible()

    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(page.getByRole('region', { name: '我发起的' }).getByText('刷新后还在')).toBeVisible()

    const sessionKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('gs.localSession.')),
    )
    expect(sessionKeys).toHaveLength(1)

    await nav(page).getByRole('link', { name: '附近', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const card = pinned(page)
    await expect(card).toBeVisible()
    await expect(card.getByText('刷新后还在')).toBeVisible()
    await expect(card.getByText('咖啡馆门口')).toBeVisible()
    await assertPrivacy(page)
  })
})
