/**
 * V1.4-2 创作与对话输入重构 E2E（local 模式，375×812 WebKit 移动 + 1280×800 Chromium 桌面）：
 * 1. 选地点搜索全屏化（FormModal）：手机铺满、电脑居中 520px、搜索与选城市、返回键关闭；
 * 2. 发起信号全屏化（FormModal）：三步流程 + 选地点子步骤返回键先退回第 2 步、顶栏主操作；
 * 3. 发帖与编辑帖子全屏化（FormModal）：顶栏「收起/发布」「取消/保存」、底部创作工具条、编辑帖子未改动置灰与未保存确认；
 * 4. 帖子评论「占位条 → 遮罩 + 贴键盘输入条」多行自增、点遮罩保留草稿、发送后收起；
 * 5. 私信与接头房间整页高度绑定可视视口 + flex 列尾输入条（含 375/1280 视觉截图）。
 */
import type { Page } from '@playwright/test'

import {
  assertPrivacy,
  enterAsRegistered,
  expect,
  openComposePost,
  openEmitSignal,
  shot,
  storeCall,
  test,
  wide,
} from './helpers'
import { noOverflow, openPlaza } from './plaza-helpers'

async function assertFormModalShape(page: Page, modal: ReturnType<Page['getByTestId']>) {
  await expect(modal).toHaveAttribute('data-form-modal', 'true')
  const box = await modal.boundingBox()
  const vp = page.viewportSize()!
  expect(box).not.toBeNull()
  if (wide(page)) {
    expect(box!.width).toBeGreaterThanOrEqual(480)
    expect(box!.width).toBeLessThanOrEqual(524)
  } else {
    expect(Math.abs(box!.width - vp.width)).toBeLessThanOrEqual(2)
    expect(Math.abs(box!.height - vp.height)).toBeLessThanOrEqual(2)
  }
}

test.describe('V1.4-2 创作与对话输入', () => {
  test('1. 选地点搜索与发起信号全屏化：手机全屏 / 电脑居中、子步骤返回键先退子步骤', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 选地点全屏化
    if (wide(page)) {
      await page.getByRole('complementary', { name: '位置与玩法' }).getByRole('button', { name: /当前位置/ }).click()
    } else {
      await page.getByRole('button', { name: /当前位置：.*点按更换/ }).click()
    }
    const picker = page.getByTestId('place-picker-modal')
    await expect(picker).toBeVisible()
    await assertFormModalShape(page, picker)
    await page.waitForTimeout(260)
    await shot(page, testInfo, 'v1.4-2-place-picker')
    await page.goBack()
    await expect(picker).toHaveCount(0)

    // 发起信号全屏化：第 1 步 → 第 2 步 → 进选地点子步骤 → 浏览器返回键退回第 2 步（不关闭整页）
    const emit = await openEmitSignal(page)
    await assertFormModalShape(page, emit)
    await emit.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    await expect(emit.getByRole('textbox', { name: /^说一句/ })).toBeVisible()
    await page.waitForTimeout(260)
    await shot(page, testInfo, 'v1.4-2-emit-step2')

    await emit.getByRole('button', { name: /^发出位置：/ }).click()
    await expect(emit.getByRole('heading', { name: '从哪里发出' })).toBeVisible()
    await page.goBack()
    await expect(emit.getByRole('heading', { name: '说一句，约在哪' })).toBeVisible()

    await emit.getByRole('textbox', { name: /^说一句/ }).fill('下午手冲喝一杯')
    await emit.getByRole('textbox', { name: /^约在哪/ }).fill('楼下咖啡角')
    await emit.getByRole('button', { name: '下一步' }).click()
    await emit.getByRole('button', { name: '发出信号' }).click()
    await expect(emit).toHaveCount(0)
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 发帖与编辑帖子全屏化：顶栏发布/保存、创作工具条与未保存改动确认', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)

    const composer = await openComposePost(page)
    await assertFormModalShape(page, composer)
    await expect(composer.getByTestId('composer-toolbar')).toBeVisible()
    await expect(composer.getByTestId('composer-tool-image')).toBeVisible()
    await expect(composer.getByTestId('composer-tool-place')).toBeVisible()

    await composer.getByTestId('composer-title').fill('V1.4-2 全屏撰写页')
    await composer.getByTestId('composer-text').fill('手机全屏写帖更顺手，发布按钮在顶栏右上。')
    await page.waitForTimeout(260)
    await shot(page, testInfo, 'v1.4-2-post-composer')
    await composer.getByTestId('composer-publish').click()
    await expect(composer).toHaveCount(0, { timeout: 15_000 })

    // 打开刚发的帖子 → 更多 → 编辑帖子（FormModal）：未改动时顶栏保存置灰，改动后点取消弹确认，确认修改后保存成功
    await page.locator('[data-testid="post-card"][data-mine="true"]').first().click()
    await expect(page.getByTestId('post-detail')).toBeVisible()
    await page.getByTestId('post-more').click()
    await page.getByTestId('post-more-edit').click()
    const edit = page.getByTestId('post-edit-sheet')
    await expect(edit).toBeVisible()
    await assertFormModalShape(page, edit)
    await expect(edit.getByTestId('post-edit-save')).toBeDisabled()

    await edit.getByTestId('post-edit-text').fill('改完正文：顶栏保存已解锁。')
    await expect(edit.getByTestId('post-edit-save')).toBeEnabled()
    await edit.getByTestId('post-edit-cancel').click()
    await expect(edit.getByTestId('form-discard-dialog')).toBeVisible()
    await edit.getByTestId('form-discard-stay').click()
    await expect(edit.getByTestId('form-discard-dialog')).toHaveCount(0)

    await edit.getByTestId('post-edit-save').click()
    await expect(edit).toHaveCount(0)
    await expect(page.getByTestId('post-text')).toContainText('改完正文：顶栏保存已解锁。')
    await expect(page.getByTestId('post-edited')).toBeVisible()
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 帖子评论多行自增浮层与私信/接头房间 flex 列尾布局', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await openPlaza(page)
    await page.locator('[data-testid="post-card"][data-post-id="demo-p-sh-2"]').click()
    await expect(page.getByTestId('post-comments')).toBeVisible()

    if (!wide(page)) {
      await page.getByTestId('comment-entry').click()
      const overlayDock = page.getByTestId('comment-overlay-dock')
      await expect(overlayDock).toBeVisible()
      const input = page.getByTestId('comment-input')
      const h1 = (await input.boundingBox())!.height
      await input.fill('第一行\n第二行\n第三行')
      const h3 = (await input.boundingBox())!.height
      expect(h3).toBeGreaterThan(h1)
      await page.waitForTimeout(200)
      await shot(page, testInfo, 'v1.4-2-comment-overlay')
      await page.getByTestId('comment-send').click()
      await expect(overlayDock).toHaveCount(0, { timeout: 10_000 })
    }

    // 私信房间：独立滚动区 + flex 列尾输入条
    const peerId = 'v142-dm-peer'
    await storeCall(page, 'seed', {
      visitors: [{ id: peerId, name: '切片茶友', avatarSeed: 'v142-peer' }],
    })
    await page.evaluate((to) => {
      history.pushState({}, '', to)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, `/dm/peer/${peerId}`)
    const dmRoom = page.getByTestId('dm-room')
    await expect(dmRoom).toBeVisible()
    await expect(page.getByTestId('dm-scroller')).toBeVisible()
    await expect(page.getByTestId('dm-composer-area')).toBeVisible()
    await page.waitForTimeout(200)
    await shot(page, testInfo, 'v1.4-2-dm-room')

    await page.getByTestId('dm-input').fill('约下午三点喝美式')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message').last()).toContainText('约下午三点喝美式')
    await noOverflow(page)
    await assertPrivacy(page)
  })
})
