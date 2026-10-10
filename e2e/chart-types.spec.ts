import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图型与足迹内容的快捷键（Shift+字母切图型、Alt+字母切到 Footprint 改内容，照 ATAS X）、「隐藏」图型、图型下拉的收藏星（#222）。
// 模拟行情 SIM1，时间固定在 03:00 UTC。看用户看到的：画布上的像素、引擎当前的图型与足迹选项、面板发出的对话框请求。

async function openChart(
  page: Page,
  settings: Record<string, unknown> = {},
  extra: { layers?: { id: string; ref: string; hidden: boolean }[]; toolbar?: boolean; width?: number } = {},
) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 360, settings, ...extra })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

const focusChart = (page: Page) => page.locator('.kc-chart-plot').focus()

/** 引擎现在的图型与足迹的内容、显示方式。 */
const engine = (page: Page) =>
  page.evaluate(() => {
    const options = window.panelHarness.chart()!.options()
    return { seriesType: options.seriesType, content: options.footprint.content, mode: options.footprint.mode }
  })

/** 主层画布上这个颜色（±12）的像素有多少；color 是 '#rrggbb'。 */
const pixels = (page: Page, color: string) =>
  page.evaluate((hex) => {
    const canvas = document.querySelector('.kc-live-chart canvas') as HTMLCanvasElement
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
    let count = 0
    for (let at = 0; at < data.length; at += 4)
      if (Math.abs(data[at] - r) <= 12 && Math.abs(data[at + 1] - g) <= 12 && Math.abs(data[at + 2] - b) <= 12) count++
    return count
  }, color)

/** 主图涨、跌、线的颜色（引擎当前用的）。 */
const colors = (page: Page) =>
  page.evaluate(() => {
    const { up, down, line } = window.panelHarness.chart()!.options().colors
    return { up, down, line }
  })

test('chart-key-line', async ({ page }) => {
  // 蜡烛图上按 Shift+L：画布从涨跌色的蜡烛变成橙色的线。
  await openChart(page, { priceLine: false, maxima: 'off', showVolume: false })
  const { up, down, line } = await colors(page)
  expect(await pixels(page, up)).toBeGreaterThan(300)
  expect(await pixels(page, down)).toBeGreaterThan(300)
  expect(await pixels(page, line)).toBe(0)
  await focusChart(page)
  await page.keyboard.press('Shift+L')
  await expect.poll(async () => (await engine(page)).seriesType).toBe('line')
  await expect.poll(() => pixels(page, line), { timeout: 5_000 }).toBeGreaterThan(300)
  await expect.poll(() => pixels(page, up)).toBe(0)
  await expect.poll(() => pixels(page, down)).toBe(0)
  // 回到蜡烛：Shift+C（不再开比较品种的搜索）。
  await page.keyboard.press('Shift+C')
  await expect.poll(async () => (await engine(page)).seriesType).toBe('candles')
  await expect.poll(() => pixels(page, up)).toBeGreaterThan(300)
  expect(await page.evaluate(() => window.panelHarness.dialogs)).toEqual([])
})

test('chart-key-chart-types', async ({ page }) => {
  // 上表每个图型键切到对应图型（引擎的图型）。
  await openChart(page)
  await focusChart(page)
  for (const [key, type] of [
    ['Shift+K', 'footprint'],
    ['Shift+T', 'hollow'],
    ['Shift+L', 'line'],
    ['Shift+B', 'bars'],
    ['Shift+H', 'hidden'],
    ['Shift+M', 'area'],
    ['Shift+C', 'candles'],
  ] as const) {
    await page.keyboard.press(key)
    await expect.poll(async () => (await engine(page)).seriesType, { message: key }).toBe(type)
  }
})

test('chart-key-footprint', async ({ page }) => {
  // Alt+V / T / B 切到 Footprint 并改内容，Alt+D 改显示方式为 Delta Profile；画线工具不会待画。
  await openChart(page)
  await focusChart(page)
  await page.keyboard.press('Alt+V')
  await expect.poll(() => engine(page)).toMatchObject({ seriesType: 'footprint', content: 'volume', mode: 'fullRow' })
  await page.keyboard.press('Alt+T')
  await expect.poll(() => engine(page)).toMatchObject({ seriesType: 'footprint', content: 'trades' })
  await page.keyboard.press('Alt+B')
  await expect.poll(() => engine(page)).toMatchObject({ seriesType: 'footprint', content: 'bidAsk' })
  await page.keyboard.press('Alt+D')
  await expect
    .poll(() => engine(page))
    .toMatchObject({ seriesType: 'footprint', content: 'bidAsk', mode: 'deltaProfile' })
  // Alt+T、Alt+V 原来让趋势线、垂直线待画：现在不了。Alt+H（水平线）不受影响，对照一下按键确实到了图上。
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  await page.keyboard.press('Alt+H')
  await expect(page.locator('.kc-chart-armed')).toContainText('水平线')
})

test('chart-key-search', async ({ page }) => {
  // 其余大写字母仍然开品种搜索（带着这个字母）；图型键不开。
  await openChart(page)
  await focusChart(page)
  await page.keyboard.press('Shift+Q')
  await page.keyboard.press('Shift+C')
  await page.keyboard.press('Shift+K')
  expect(await page.evaluate(() => window.panelHarness.dialogs)).toEqual([{ type: 'instruments', query: 'Q' }])
})

test('chart-hidden', async ({ page }) => {
  // 隐藏图型：主图的价格（蜡烛）一个像素也不画，指标（EMA）还在；价格轴照常按 K 线的高低缩放。
  const layers = [{ id: 'ema', ref: 'ema', hidden: false }]
  await openChart(page, { priceLine: false, maxima: 'off', showVolume: false }, { layers })
  const { up, down } = await colors(page)
  const study = await page.evaluate(() => window.panelHarness.chart()!.studyReadout(null)[0].values[0].color)
  const scale = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const main = chart.panes()[0]
      return [chart.coordinateToPrice(0, main.id), chart.coordinateToPrice(main.height, main.id)]
    })
  const before = { up: await pixels(page, up), down: await pixels(page, down), study: await pixels(page, study) }
  expect(before.up).toBeGreaterThan(300)
  expect(before.study).toBeGreaterThan(100)
  const axis = await scale()
  await focusChart(page)
  await page.keyboard.press('Shift+H')
  await expect.poll(async () => (await engine(page)).seriesType).toBe('hidden')
  await expect.poll(() => pixels(page, up), { timeout: 5_000 }).toBe(0)
  expect(await pixels(page, down)).toBe(0)
  // 指标还在（线的颜色），价格轴一点没变。
  expect(await pixels(page, study)).toBeGreaterThan(100)
  const after = await scale()
  expect(after[0]).toBeCloseTo(axis[0]!, 6)
  expect(after[1]).toBeCloseTo(axis[1]!, 6)
  // 主序列的数据还在，图例照常读出开高低收。
  expect(await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().length)).toBeGreaterThan(10)
})

test('chart-favorite-chart-types', async ({ page }) => {
  // 图型下拉：每行一颗星，点星以后工具条上多出这个图型的按钮；点按钮切过去。
  await openChart(page, {}, { toolbar: true, width: 960 })
  const toolbar = page.getByRole('group', { name: '收藏的图表类型' })
  await expect(toolbar).toHaveCount(0)
  await page.getByRole('button', { name: '图表类型：蜡烛' }).click()
  const menu = page.getByRole('menu', { name: '图表类型：蜡烛' })
  // 照 TradingView 分组：组间有分隔线（七组六条），有快捷键的行标出键。
  await expect(menu.getByRole('separator')).toHaveCount(6)
  await expect(menu.getByRole('menuitemcheckbox', { name: '收藏：线', exact: true })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /Footprint.*Shift\+K/ })).toBeVisible()
  await menu.getByRole('menuitemcheckbox', { name: '收藏：线', exact: true }).click()
  await menu.getByRole('menuitemcheckbox', { name: '收藏：隐藏', exact: true }).click()
  // 点星只收藏：菜单没关，图型没变。
  await expect(menu).toBeVisible()
  expect((await engine(page)).seriesType).toBe('candles')
  await expect(menu.getByRole('menuitemcheckbox', { name: '取消收藏：线', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(toolbar.getByRole('button')).toHaveText(['线', '隐藏'])
  await expect(toolbar.getByRole('button', { name: '线' })).toHaveAttribute('aria-pressed', 'false')
  await toolbar.getByRole('button', { name: '线' }).click()
  await expect.poll(async () => (await engine(page)).seriesType).toBe('line')
  await expect(toolbar.getByRole('button', { name: '线' })).toHaveAttribute('aria-pressed', 'true')
  await toolbar.getByRole('button', { name: '隐藏' }).click()
  await expect.poll(async () => (await engine(page)).seriesType).toBe('hidden')
  // 再点星取消：按钮没了。
  await page.getByRole('button', { name: '图表类型：隐藏' }).click()
  await page.getByRole('menuitemcheckbox', { name: '取消收藏：线', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(toolbar.getByRole('button')).toHaveText(['隐藏'])
})

test('chart-footprint-submenu', async ({ page }) => {
  // 图型下拉的 Footprint ▸：列内容几项和快捷键，选了切到 Footprint 并改内容。
  await openChart(page, {}, { toolbar: true, width: 960 })
  await page.getByRole('button', { name: '图表类型：蜡烛' }).click()
  await page.getByRole('menuitem', { name: /^Footprint Shift\+K/ }).hover()
  // 子菜单的名字取自触发它的那一行（连快捷键）。
  const sub = page.getByRole('menu', { name: /^Footprint Shift\+K/ })
  await expect(sub.getByRole('menuitemcheckbox')).toHaveText([
    /Volume\s*Alt\s*V/,
    /Trades\s*Alt\s*T/,
    /Bid × Ask\s*Alt\s*B/,
    /Delta Profile\s*Alt\s*D/,
    /Volume and Delta/,
  ])
  await expect(sub.getByRole('menuitem', { name: 'Footprint 设置…' })).toBeVisible()
  await sub.getByRole('menuitemcheckbox', { name: /Volume and Delta/ }).click()
  await expect.poll(() => engine(page)).toMatchObject({ seriesType: 'footprint', content: 'volumeDelta' })
})
