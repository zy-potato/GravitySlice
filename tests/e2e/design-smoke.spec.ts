/**
 * M0 E2E 冒烟：/design 设计规范页在 mobile(375×812) 与 desktop(1280×800) 两个项目下
 * 均应正常渲染且无 console 错误；截图默认写 test-results/，设 GS_REPORT_DATE 时归档到 reports/e2e-<日期>/。
 *
 * 注意：M0 阶段唯一的页面是 /design（token/组件展示）。广场/发信号/回应/演示模式等
 * 业务 UI 属 M1–M3，对应 E2E 一并延后，清单见 tests/e2e/README.md。
 * 本测试只访问本地 dev server（playwright.config.ts webServer 自动拉起），不触达任何线上站点。
 */
import path from 'node:path'

import { expect, test } from '@playwright/test'

import { e2eArchiveDir } from '../report-output'

test('/design 渲染正常且无 console 错误', async ({ page }, testInfo) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[console] ${msg.text()}`)
  })
  page.on('pageerror', (err) => consoleErrors.push(`[pageerror] ${String(err)}`))

  await page.goto('/design')

  // 页面标题与关键区块可见（token + 组件展示）
  await expect(page.getByRole('heading', { level: 1, name: '设计规范' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: '颜色' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: '字体' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: '间距与圆角' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: '动效' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: '组件' })).toBeVisible()
  // 关键交互组件入口存在
  await expect(page.getByRole('button', { name: '主按钮' })).toBeVisible()
  await expect(page.getByRole('button', { name: '发起信号（打开抽屉）' })).toBeVisible()
  // 切片栏渲染（6 个切片名）
  await expect(page.getByText('下楼放风').first()).toBeVisible()

  // 等待入场动效稳定后整页截图
  await page.waitForTimeout(600)
  const project = testInfo.project.name
  const shotName = project === 'mobile' ? 'design-mobile.png' : 'design-desktop.png'
  const dir = e2eArchiveDir()
  await page.screenshot({ path: dir ? path.join(dir, shotName) : testInfo.outputPath(shotName), fullPage: true })

  expect(consoleErrors, `发现 console 错误:\n${consoleErrors.join('\n')}`).toEqual([])
})
