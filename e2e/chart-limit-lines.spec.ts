// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { loadSimDirectory } from '@katanaview/market/sim'
import { MAGENTA, change, frames, scan } from './chart-pixels'
import { SIM1, openPanel, openSettingsTab } from './support'

// 涨跌停价线（#458）：设置 › 价格轴 › 涨跌停价，只在品种有涨跌幅规则时显示。断言用户看得到的：价格轴上写着的「涨停」「跌停」和价
// （画布上的字）、横线在价上的像素（颜色设成品红，画布上没有别的品红）、设置项在 A 股的图上有、在加密货币的图上没有。
// 模拟 A 股沪主板 605990（±10%），时间固定在 2026-10-08（周四）上海时间 10:30；期望值用整数算术从行情的昨收另算，不拿被测的函数当答案。

const STOCK = '605990.XSHG'
const NOW = Date.parse('2026-10-08T10:30:00+08:00')

const expected = () => {
  const { instruments, quotes } = loadSimDirectory({ now: () => NOW })
  const tick = instruments.find((item) => item.ref === STOCK)!.tickSize
  const ticks = Math.round(quotes.get(STOCK)!.prevClose! / tick)
  // 涨跌幅 10%：整数价位上 ×11/10、×9/10，四舍五入（半个价位进一）。
  const up = Math.floor((ticks * 11 + 5) / 10) * tick
  const down = Math.floor((ticks * 9 + 5) / 10) * tick
  return { up: up.toFixed(2), down: down.toFixed(2) }
}

async function spyText(page: Page) {
  await page.addInitScript(() => {
    const texts: string[] = []
    Object.assign(window, { drawnTexts: texts })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      texts.push(String(text))
      return original.call(this, text, ...rest)
    }
  })
}
const drawnTexts = async (page: Page) => {
  await page.evaluate(() => {
    ;(window as unknown as { drawnTexts: string[] }).drawnTexts.length = 0
    window.panelHarness.chart()!.applyOptions({})
  })
  await frames(page)
  await frames(page)
  return page.evaluate(() => [...new Set((window as unknown as { drawnTexts: string[] }).drawnTexts)])
}

async function open(page: Page, symbol: string, settings: Record<string, unknown>, extra = {}) {
  await spyText(page)
  await openPanel(page, { kind: 'chart', symbol, settings, width: 760, height: 500, time: NOW, ...extra })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

/** 把价格轴范围摆成装得下两条线（涨跌停价离现价远，自动缩放不为线留地方，同 TradingView 的价格线）；返回线所在的行。 */
async function frameLines(page: Page) {
  const want = expected()
  await page.evaluate(
    ({ up, down }) =>
      window.panelHarness.chart()!.setVisiblePriceRange({ low: Number(down) * 0.97, high: Number(up) * 1.03 }),
    want,
  )
  await frames(page)
  const rows = await page.evaluate(({ up, down }) => {
    const chart = window.panelHarness.chart()!
    return [chart.priceToCoordinate(Number(up)), chart.priceToCoordinate(Number(down))]
  }, want)
  return rows as [number, number]
}

test('limit-lines: 勾了值和线，价格轴上写着涨停价、跌停价，横线正好在价上', async ({ page }) => {
  await open(page, STOCK, { limitLines: ['value', 'line'], limitLinesColor: '#ff00ff' })
  const want = expected()
  // 主板 ±10%：涨停 / 跌停价是昨收的 1.1 / 0.9 倍（取整后）。
  await expect.poll(() => drawnTexts(page).then((texts) => texts.join('|'))).toContain('涨停')
  const texts = await drawnTexts(page)
  expect(texts).toContain('涨停')
  expect(texts).toContain('跌停')
  expect(texts).toContain(want.up)
  expect(texts).toContain(want.down)
  // 横线：品红像素在涨停价、跌停价对应的行上。
  const [upRow, downRow] = await frameLines(page)
  expect(downRow).toBeGreaterThan(upRow)
  for (const y of [upRow, downRow]) {
    await expect
      .poll(async () => (await scan(page, 0, { x0: 0, y0: y - 2, x1: 400, y1: y + 2 }, MAGENTA)).hits)
      .toBeGreaterThan(20)
  }
})

test('limit-lines: 只开值没有横线、只开线没有标签，都不选什么也不画', async ({ page }) => {
  await open(page, STOCK, { limitLines: ['value'], limitLinesColor: '#ff00ff' })
  const want = expected()
  expect(await drawnTexts(page)).toContain(want.up)
  await change(page, { limitLines: ['line'] })
  await frameLines(page)
  await expect.poll(async () => (await drawnTexts(page)).includes('涨停')).toBe(false)
  await expect.poll(async () => (await scan(page, 0, null, MAGENTA)).hits).toBeGreaterThan(20)
  await change(page, { limitLines: [] })
  await expect.poll(async () => (await scan(page, 0, null, MAGENTA)).hits).toBe(0)
  expect(await drawnTexts(page)).not.toContain('涨停')
})

test('limit-lines: 加密货币没有涨跌停规则，勾了也不画', async ({ page }) => {
  await open(page, SIM1, { limitLines: ['value', 'line'], limitLinesColor: '#ff00ff' })
  expect(await drawnTexts(page)).not.toContain('涨停')
  expect((await scan(page, 0, null, MAGENTA)).hits).toBe(0)
})

test('limit-lines: 设置栏里 A 股的图有「涨跌停价」，加密货币的图没有；选了值和线形图图上就有', async ({ page }) => {
  await open(page, STOCK, {}, { width: 1400, height: 700, toolbar: true, settingsWindow: true })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '价格轴')
  const section = page.locator('.kc-dock [data-section="priceAxis"]')
  const trigger = section.getByRole('combobox', { name: '涨跌停价' })
  await trigger.scrollIntoViewIfNeeded()
  await expect(trigger).toHaveText('隐藏')
  expect(await drawnTexts(page)).not.toContain('涨停')
  await trigger.click()
  await page.getByRole('option', { name: '值', exact: true }).click()
  await expect(trigger).toHaveText('值')
  await expect.poll(async () => (await drawnTexts(page)).includes('涨停')).toBe(true)
  await page.keyboard.press('Escape')
  await expect(section.getByText('涨跌停价颜色')).toBeVisible()
})

test('limit-lines: 加密货币的设置栏没有「涨跌停价」', async ({ page }) => {
  await open(page, SIM1, {}, { width: 1400, height: 700, toolbar: true, settingsWindow: true })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '价格轴')
  const section = page.locator('.kc-dock [data-section="priceAxis"]')
  await expect(section.getByRole('combobox', { name: '前一天收盘' })).toBeVisible()
  await expect(section.getByText('涨跌停价')).toHaveCount(0)
})
