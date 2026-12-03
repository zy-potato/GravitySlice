// design-v1.3-4c：核对 design-v1.3-4b 遗留 4 项（local 模式 dev，5192）。
import { chromium, webkit } from '@playwright/test'

const BASE = process.env.BASE ?? 'http://localhost:5192'
const OUT = 'reviews/shots-v1.3-4c'

async function run(type, name, viewport, colorScheme) {
  const browser = await type.launch()
  const page = await (await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 2 })).newPage()
  await page.goto(`${BASE}/`)
  await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
  await page.getByRole('button', { name: '进入' }).click()
  await page.waitForTimeout(2500)

  // 1) 隐私页：游客引导按钮 + 点置灰开关
  await page.goto(`${BASE}/me/privacy`)
  await page.getByTestId('privacy-visibility-login').waitFor({ timeout: 15000 })
  await page.getByTestId('privacy-visibility-login').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${OUT}/${name}-4b-privacy-guest.png` })
  console.log(name, 'login btn', await page.getByTestId('privacy-visibility-login').boundingBox())
  const sw = page.getByTestId('privacy-hide-follows')
  console.log(name, 'switch aria', await sw.evaluate((e) => ({ dis: e.getAttribute('aria-disabled'), role: e.getAttribute('role'), cursor: getComputedStyle(e).cursor })))
  await sw.click({ force: true })
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${OUT}/${name}-4b-privacy-switch-press.png` })

  // 2) 搜索：热榜「新」+ 联想 combobox
  await page.goto(`${BASE}/search`)
  await page.waitForTimeout(2500)
  await page.screenshot({ path: `${OUT}/${name}-4b-search-explore.png`, fullPage: true })
  console.log(name, 'badges', await page.$$eval('[data-testid=search-trending] li, [data-testid^=search-trending-post] ', (els) => els.length))
  const input = page.getByTestId('search-input')
  await input.fill('咖啡')
  await input.press('Enter')
  await page.waitForTimeout(1500)
  await input.fill('')
  await input.fill('咖')
  await page.waitForTimeout(500)
  await input.press('ArrowDown')
  await page.waitForTimeout(200)
  console.log(
    name,
    'combobox',
    await input.evaluate((e) => ({
      role: e.getAttribute('role'),
      expanded: e.getAttribute('aria-expanded'),
      controls: e.getAttribute('aria-controls'),
      active: e.getAttribute('aria-activedescendant'),
      live: document.querySelector('[data-testid=search-suggestions-live]')?.textContent,
      opts: [...document.querySelectorAll('[role=option]')].map((o) => [o.id, o.getAttribute('aria-selected'), o.textContent]),
    })),
  )
  await page.screenshot({ path: `${OUT}/${name}-4b-search-suggest.png` })
  await browser.close()
}

await run(webkit, 'm-light', { width: 375, height: 812 }, 'light')
await run(webkit, 'm-dark', { width: 375, height: 812 }, 'dark')
await run(chromium, 'd-light', { width: 1280, height: 800 }, 'light')
