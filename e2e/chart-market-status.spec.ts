// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { SIM1, openPanel, setTime } from './support'

// 图例上的市场状态与品种信息窗（#700）：一只模拟 A 股（模拟市场里 venue 是上交所，时段照 rules.ts 的沪深规则），
// 测试车道把服务与浏览器的时间一起拨（setTime）。2026-10-08 是周四、国庆休市后第一个交易日，北京时间。
// 断言用户看到的：图例上那几个字和灯、它算出来的颜色与尺寸；品种信息窗里「最小变动价位」那一行的值。

const ASHARE = '605990.XSHG'
const bj = (clock: string) => Date.parse(`2026-10-08T${clock}:00+08:00`)

async function openChart(page: Page, time: number) {
  await page.setViewportSize({ width: 1100, height: 560 })
  await openPanel(page, {
    kind: 'chart',
    symbol: ASHARE,
    width: 1000,
    height: 460,
    time,
    displayZone: 'Asia/Shanghai',
    settings: { timeframe: 'M1', legendMarketStatus: true },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

const market = (page: Page) => page.locator('.kc-legend-row.is-symbol .kc-legend-market')

test('chart-market-status-ashare', async ({ page }) => {
  await openChart(page, bj('10:00'))
  await expect(market(page)).toHaveText('开盘', { timeout: 10_000 })
  const open = await market(page).evaluate((element) => {
    const box = element.getBoundingClientRect()
    const led = element.querySelector('.k-led')!
    return {
      width: box.width,
      height: box.height,
      visible: getComputedStyle(element).visibility === 'visible',
      led: led.getAttribute('aria-label'),
      ledColor: getComputedStyle(led).backgroundColor,
      color: getComputedStyle(element).color,
    }
  })
  expect(open.width).toBeGreaterThan(0)
  expect(open.height).toBeGreaterThan(0)
  expect(open.visible).toBe(true)
  expect(open.led).toBe('开盘')

  // 拨到午休：同一张图上的字跟着变成「午休」，颜色换成琥珀（不是开盘的绿）。
  await setTime(page, bj('11:45'))
  await expect(market(page)).toHaveText('午休', { timeout: 10_000 })
  const lunch = await market(page).evaluate((element) => getComputedStyle(element).color)
  expect(lunch).not.toBe(open.color)

  // 拨回连续竞价：又是「开盘」。
  await setTime(page, bj('13:30'))
  await expect(market(page)).toHaveText('开盘', { timeout: 10_000 })
})

test('chart-market-status-lunch-on-load', async ({ page }) => {
  // 直接在午休里打开：第一次画出来就是「午休」。
  await openChart(page, bj('11:45'))
  await expect(market(page)).toHaveText('午休', { timeout: 10_000 })
})

test('chart-symbol-info-dialog', async ({ page }) => {
  await openChart(page, bj('10:00'))
  // 图例品种行悬停出的 i 按钮打开品种信息窗。
  await page.locator('.kc-legend-row.is-symbol').hover()
  await page.getByRole('button', { name: '品种信息' }).click()
  const dialog = page.getByRole('dialog', { name: '品种信息' })
  await expect(dialog).toBeVisible()
  const row = (field: string) => dialog.locator(`[data-field="${field}"] dd`)
  await expect(row('tick')).toHaveText('0.01')
  await expect(row('tick')).toBeVisible()
  await expect(dialog.locator('[data-field="tick"] dt')).toHaveText('最小变动价位')
  await expect(row('code')).toHaveText('605990')
  await expect(row('venue')).toHaveText('上交所')
  await expect(row('zone')).toHaveText('Asia/Shanghai（UTC+8）')
  // 数据源没给合约乘数：写「未知」，不编。
  await expect(row('multiplier')).toHaveText('未知')
  await expect(row('sessions')).toContainText('11:30–13:00 午休')
  expect(await a11yProblems(page, 'symbol-info')).toEqual([])
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  // 右键菜单里没有了（#1832）：入口只在图例品种行的 i。
  await page.locator('.kc-chart-plot').click({ button: 'right', position: { x: 300, y: 200 } })
  await expect(page.getByRole('menuitem', { name: '品种信息…' })).toHaveCount(0)
})

test('chart-market-status-switch：换品种的那一帧不写上一个品种的状态（#1255）', async ({ page }) => {
  // 先在午休里打开 A 股：图例写「午休」。再换成模拟加密（7×24）：换过去以后图例那一格只能是空的或新品种的状态，不能出现「午休」。
  // 只闪一帧的话轮询读不到：换品种之前在图例上挂一个 MutationObserver，品种行每变一次就记下它当时的字。
  await openChart(page, bj('11:45'))
  await expect(market(page)).toHaveText('午休', { timeout: 10_000 })
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { legendSeen: seen })
    const legend = document.querySelector('.kc-legend:not(.is-pane)')!
    new MutationObserver(() => {
      const row = legend.querySelector('.kc-legend-row.is-symbol')
      seen.push(row?.textContent ?? '')
    }).observe(legend, { subtree: true, childList: true, characterData: true, attributes: true })
  })
  await page.evaluate((symbol) => window.panelHarness.panelSymbol(symbol), SIM1)
  await expect(page.locator('.kc-legend-row.is-symbol')).toContainText('SIM1', { timeout: 10_000 })
  await expect(market(page)).not.toHaveText('午休')
  const seen = await page.evaluate(() => (window as unknown as { legendSeen: string[] }).legendSeen)
  // 换过去以后（品种行里已经是新品种的字）的每一帧都不带上一个品种的「午休」
  expect(seen.filter((text) => text.includes('SIM1') && text.includes('午休'))).toEqual([])
  expect(seen.some((text) => text.includes('SIM1'))).toBe(true)
})
