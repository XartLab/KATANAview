// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图例上点周期改周期（#225，对齐表 TradingView 6.90）：图例里品种后面的周期是按钮，点开的是工具条同一块周期面板。
// 测试台模拟行情，时间固定在 03:00 UTC。断言的都是用户看得到的：图例与工具条按钮上的字、面板里的行、图上相邻两根柱隔多久、
// 真实的点击与键盘、焦点落在哪。

type Settings = Record<string, unknown>

async function openChart(page: Page, settings: Settings = {}, { width = 1500, toolbar = true, tall = false } = {}) {
  // 面板最高 480，视口不够高时弹层会翻到上面去；要量弹层贴在图例下面时给足高度。
  await page.setViewportSize({ width: width + 40, height: tall ? 900 : 520 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width, height: 440, settings, toolbar })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

const legendInterval = (page: Page) => page.getByRole('button', { name: /，改时间框架$/ })
const toolbarInterval = (page: Page) => page.getByRole('button', { name: /^时间框架：/ })
const panel = (page: Page) => page.getByRole('dialog', { name: '时间框架' })
const row = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true })

/** 图上最后几根相邻两根柱的开盘间隔（图表引擎里柱的 time 是同一个单位，只比大小）。 */
const barStep = (page: Page) =>
  page.evaluate(() => {
    const bars = window.panelHarness.chart()?.mainSeries().bars() ?? []
    return bars.length > 3 ? bars[bars.length - 2].time - bars[bars.length - 3].time : 0
  })

test('点图例上的周期出周期面板，选 15 分钟后图例与工具条按钮一起变 M15，图换成 15 分钟柱', async ({ page }) => {
  await openChart(page, { timeframe: 'M5' }, { tall: true })
  await expect(legendInterval(page)).toHaveText('5m')
  await expect(toolbarInterval(page)).toHaveAttribute('aria-label', '时间框架：5m')
  const step5 = await barStep(page)
  expect(step5).toBeGreaterThan(0)

  await legendInterval(page).click()
  await expect(panel(page)).toBeVisible()
  // 同一块面板：当前周期那一行打勾，跟从工具条打开一样；弹层锚在图例上（贴着图例周期按钮的下方）。
  await expect(row(page, '5 分钟')).toHaveAttribute('aria-current', 'true')
  const anchor = (await legendInterval(page).boundingBox())!
  const popup = (await panel(page).boundingBox())!
  expect(popup.y).toBeGreaterThanOrEqual(anchor.y + anchor.height - 1)
  expect(popup.y).toBeLessThan(anchor.y + anchor.height + 12)
  expect(Math.abs(popup.x - anchor.x)).toBeLessThan(12)

  await row(page, '15 分钟').click()
  await expect(panel(page)).toBeHidden()
  await expect(legendInterval(page)).toHaveText('15m')
  await expect(toolbarInterval(page)).toHaveAttribute('aria-label', '时间框架：15m')
  await expect.poll(() => barStep(page), { timeout: 20_000 }).toBe(step5 * 3)
  await expect(legendInterval(page)).toBeFocused()
})

test('面板里的行为跟工具条打开一样：星收藏出现在工具条上，面板不关', async ({ page }) => {
  await openChart(page, { timeframe: 'M15', favoriteTimeframes: ['H1', 'D'] })
  await legendInterval(page).click()
  const star = panel(page).getByRole('button', { name: '收藏 5 分钟', exact: true })
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page)).toBeVisible()
  await expect(page.getByRole('group', { name: '收藏的时间框架' }).getByRole('button')).toHaveText(['5m', '1h', 'D'])
  await expect(legendInterval(page)).toHaveText('15m')
})

test('键盘：Tab 到图例周期，Enter 打开且焦点在当前行，Esc 关上后焦点回到图例周期', async ({ page }) => {
  await openChart(page, { timeframe: 'M15' })
  await page.getByRole('button', { name: /^交易所：/ }).focus()
  await page.keyboard.press('Tab')
  await expect(legendInterval(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await expect(row(page, '15 分钟')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(legendInterval(page)).toBeFocused()
  // Space 也能开。
  await page.keyboard.press('Space')
  await expect(panel(page)).toBeVisible()
  await expect(row(page, '15 分钟')).toBeFocused()
})

test('面板里敲字母不会冒到图上去开品种搜索', async ({ page }) => {
  await openChart(page, { timeframe: 'M15' })
  await legendInterval(page).click()
  await expect(row(page, '15 分钟')).toBeFocused()
  await page.keyboard.press('b')
  await page.keyboard.press('ArrowDown')
  await expect(panel(page)).toBeVisible()
  expect(await page.evaluate(() => window.panelHarness.dialogs.length)).toBe(0)
})

test('窄到周期按钮进了 ⋮：图例上的周期照样能开，选了一行图例跟着变', async ({ page }) => {
  await openChart(page, { timeframe: 'M5' }, { width: 300 })
  await expect(toolbarInterval(page)).toBeHidden()
  await expect(legendInterval(page)).toBeVisible()
  await legendInterval(page).click()
  await expect(panel(page)).toBeVisible()
  await row(page, '15 分钟').click()
  await expect(legendInterval(page)).toHaveText('15m')
  expect(await page.evaluate(() => window.panelHarness.chart()?.mainSeries().bars().length)).toBeGreaterThan(0)
})

test('测试台不挂工具条时，图例上的周期照样能点', async ({ page }) => {
  await openChart(page, { timeframe: 'M5' }, { toolbar: false })
  await expect(toolbarInterval(page)).toHaveCount(0)
  await legendInterval(page).click()
  await row(page, '1 小时').click()
  await expect(legendInterval(page)).toHaveText('1h')
})

test('图例周期是有名字的按钮，悬停有底色', async ({ page }) => {
  await openChart(page, { timeframe: 'M5' })
  await expect(legendInterval(page)).toHaveAccessibleName('5m，改时间框架')
  const background = () => legendInterval(page).evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(await background()).toBe('rgba(0, 0, 0, 0)')
  await legendInterval(page).hover()
  await expect.poll(background).not.toBe('rgba(0, 0, 0, 0)')
  expect(await legendInterval(page).evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer')
})
