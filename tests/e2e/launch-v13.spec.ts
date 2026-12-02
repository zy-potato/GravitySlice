import { expect, test } from '@playwright/test'
import { confirmAndEnter } from './helpers'

test.describe('V1.3-1 合规页、申诉入口与 G1 二维码分享卡片', () => {
  test('未进入首屏即可访问《用户服务协议》《隐私政策》（含 G2 披露）与申诉页', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('welcome-terms-link')).toBeVisible()
    await expect(page.getByTestId('welcome-privacy-link')).toBeVisible()
    await expect(page.getByTestId('welcome-appeal-link')).toBeVisible()

    await page.getByTestId('welcome-privacy-link').click()
    await expect(page.getByTestId('legal-privacy-page')).toBeVisible()
    await expect(page.getByText('个性化内容推荐机制与关闭开关（G2 披露）')).toBeVisible()
    await expect(page.getByText('绝不采集或使用精确 GPS 坐标、性别、年龄')).toBeVisible()

    await page.getByTestId('legal-appeal-link').click()
    await expect(page.getByTestId('appeal-page')).toBeVisible()
    await expect(page.getByTestId('appeal-slice-id')).toBeVisible()

    await page.goto('/legal/terms')
    await expect(page.getByTestId('legal-terms-page')).toBeVisible()
    await expect(page.getByText('1. 适用资格与账号规则')).toBeVisible()
  })

  test('关于页显示 1.1.0 版本号，主页与帖子详情可打开带二维码分享卡片', async ({ page }) => {
    await page.goto('/')
    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })

    // 核对关于页版本号与合规链接
    await page.goto('/me/settings/about')
    await expect(page.getByTestId('settings-about-version')).toContainText('1.1.0')
    await expect(page.getByTestId('about-terms-link')).toBeVisible()
    await expect(page.getByTestId('about-privacy-link')).toBeVisible()
    await expect(page.getByTestId('about-appeal-link')).toBeVisible()

    // 打开广场第一篇帖子详情，验证 G1 二维码分享卡片
    await page.goto('/plaza')
    const firstPost = page.locator('a[href^="/plaza/"]').first()
    await expect(firstPost).toBeVisible({ timeout: 10_000 })
    await firstPost.click()
    await expect(page.getByTestId('post-share-card-btn')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('post-share-card-btn').click()
    await expect(page.getByTestId('share-card-sheet')).toBeVisible()
    await expect(page.getByTestId('share-card-qr').locator('svg')).toBeVisible()
    await page.getByLabel('关闭分享卡片').click()
    await expect(page.getByTestId('share-card-sheet')).toBeHidden()

    // 打开本人主页，验证 G1 二维码名片
    await page.goto('/me')
    await page.getByTestId('me-open-profile').click()
    await expect(page.getByTestId('profile-qr-btn')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('profile-qr-btn').click()
    await expect(page.getByTestId('share-card-sheet')).toBeVisible()
    await expect(page.getByTestId('share-card-qr').locator('svg')).toBeVisible()
  })
})
