// SPDX-License-Identifier: AGPL-3.0-only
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
  // 等到图表第一次画出来再读像素：页面的帧由假时钟驱动，只等几帧会读到还没画的画布（见 harness 的 settle）
  await page.evaluate(() => window.panelHarness.settle())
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
  // Alt+V / T / B 切到 Footprint 并改内容，Alt+D 改显示方式为 Delta 分布；画线工具不会待画。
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
  // 图型下拉：每行一个图标、一颗星。工具条照 TradingView 的 Bar's style：没收藏是当前图型的图标加 ▾；
  // 收藏一个就这一个图标按钮（点它开下拉）；收藏两个以上是图标按钮依次排开，后面一个只有 ▾ 的下拉按钮。
  await openChart(page, {}, { toolbar: true, width: 960 })
  const bar = page.getByRole('toolbar', { name: '面板工具条' })
  const group = bar.getByRole('group', { name: '收藏的图表类型' })
  const icon = (name: string) => bar.getByRole('button', { name, exact: true }).locator('svg')

  // 没收藏：一个按钮，当前（蜡烛）的图标加 ▾。
  await expect(group).toHaveCount(0)
  const dropdown = bar.getByRole('button', { name: '图表类型：蜡烛' })
  await expect(dropdown.locator('svg')).toHaveClass(/lucide-chart-candles/)
  await expect(dropdown).toContainText('▾')

  await dropdown.click()
  const menu = page.getByRole('menu', { name: '图表类型：蜡烛' })
  // 照 TradingView 分组：组间有分隔线（七组六条），最后一条隔开「分时」预设（#459，不是图型）共七条，有快捷键的行标出键，每一行（17 个图型）左边一个图标。
  await expect(menu.getByRole('separator')).toHaveCount(7)
  await expect(menu.locator('.k-pop-label svg')).toHaveCount(17)
  await expect(menu.getByRole('menuitem', { name: /足迹图.*Shift\+K/ })).toBeVisible()
  await menu.getByRole('menuitemcheckbox', { name: '收藏：线', exact: true }).click()
  // 点星只收藏：菜单没关（工具条上的按钮换成了「线」，菜单的名字跟着换），图型没变。
  const open = page.getByRole('menu')
  await expect(open).toBeVisible()
  expect((await engine(page)).seriesType).toBe('candles')
  await expect(open.getByRole('menuitemcheckbox', { name: '取消收藏：线', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  // 收藏了一个：只有这一个图标按钮（名字在 aria-label），没有 ▾；点它开下拉，不直接切。
  await expect(group).toHaveCount(0)
  await expect(bar.getByRole('button', { name: /^图表类型/ })).toHaveCount(0)
  await expect(icon('线')).toHaveClass(/lucide-chart-line/)
  await expect(bar.getByRole('button', { name: '线', exact: true })).not.toContainText('▾')
  await bar.getByRole('button', { name: '线', exact: true }).click()
  const one = page.getByRole('menu', { name: '线', exact: true })
  await expect(one).toBeVisible()
  expect((await engine(page)).seriesType).toBe('candles')
  await one.getByRole('menuitemcheckbox', { name: '收藏：隐藏', exact: true }).click()
  await page.keyboard.press('Escape')

  // 收藏了两个：图标按钮排开（按下拉里的顺序），当前图型的按下，后面只有 ▾ 的下拉按钮。
  await expect(group.getByRole('button')).toHaveText(['', ''])
  for (const name of ['线', '隐藏'])
    await expect(group.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false')
  await expect(group.getByRole('button', { name: '线' }).locator('svg')).toHaveClass(/lucide-chart-line/)
  await expect(group.getByRole('button', { name: '隐藏' }).locator('svg')).toHaveClass(/lucide-eye-off/)
  const caret = bar.getByRole('button', { name: '图表类型：蜡烛' })
  await expect(caret).toHaveText('▾')
  await expect(caret.locator('svg')).toHaveCount(0)
  await group.getByRole('button', { name: '线' }).click()
  await expect.poll(async () => (await engine(page)).seriesType).toBe('line')
  await expect(group.getByRole('button', { name: '线' })).toHaveAttribute('aria-pressed', 'true')
  await group.getByRole('button', { name: '隐藏' }).click()
  await expect.poll(async () => (await engine(page)).seriesType).toBe('hidden')
  await expect(group.getByRole('button', { name: '隐藏' })).toHaveAttribute('aria-pressed', 'true')

  // 再点星取消：回到一个，再回到没有。
  await bar.getByRole('button', { name: '图表类型：隐藏' }).click()
  await page.getByRole('menuitemcheckbox', { name: '取消收藏：线', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(group).toHaveCount(0)
  await bar.getByRole('button', { name: '隐藏', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: '取消收藏：隐藏', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(bar.getByRole('button', { name: '图表类型：隐藏' }).locator('svg')).toHaveClass(/lucide-eye-off/)
})

test('chart-chart-type-slot', async ({ page }) => {
  // 收藏三个，面板约 715 宽：图型下拉的按钮看得见。收藏与下拉是同一个工具槽：窄了一起进 ⋮，不会收藏还在、下拉没了。
  await openChart(page, { favoriteChartTypes: ['candles', 'line', 'footprint'] }, { toolbar: true, width: 715 })
  const group = page.getByRole('group', { name: '收藏的图表类型' })
  const dropdown = page.getByRole('button', { name: /^图表类型：/ })
  await expect(group.getByRole('button')).toHaveCount(3)
  await expect(group.getByRole('button').nth(0)).toHaveAttribute('aria-pressed', 'true')
  await expect(dropdown).toBeVisible()
  const pane = (await page.locator('#pane').boundingBox())!
  const box = (await dropdown.boundingBox())!
  expect(box.x).toBeGreaterThan(0)
  expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width)

  // 把面板一点一点收窄：每个宽度上两者要么都在、要么都不在。
  let hiddenAt = 0
  for (let width = 700; width >= 200; width -= 10) {
    await page.evaluate(async (next) => {
      document.getElementById('pane')!.style.width = `${next}px`
      for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
    }, width)
    const shown = [await group.isVisible(), await dropdown.isVisible()]
    expect(shown[0], `宽 ${width}：收藏按钮 ${shown[0]}，下拉 ${shown[1]}`).toBe(shown[1])
    if (!shown[1] && !hiddenAt) hiddenAt = width
  }
  expect(hiddenAt, '收窄到 200 以前应该有一个宽度把它们收进 ⋮').toBeGreaterThan(0)
  // 收进 ⋮ 以后里面是图型子菜单（带当前图型的名字）。
  await page.getByRole('button', { name: '更多工具' }).click()
  await expect(page.getByRole('menuitem', { name: /^图表类型：蜡烛/ })).toBeVisible()
})

test('chart-footprint-submenu', async ({ page }) => {
  // 图型下拉的 Footprint ▸：列内容几项和快捷键，选了切到 Footprint 并改内容。
  await openChart(page, {}, { toolbar: true, width: 960 })
  await page.getByRole('button', { name: '图表类型：蜡烛' }).click()
  await page.getByRole('menuitem', { name: /^足迹图 Shift\+K/ }).hover()
  // 子菜单的名字是 MenuEntries 里给的 aria-label：只有行名「足迹图」，不带快捷键（触发它的那一行才带）。
  const sub = page.getByRole('menu', { name: '足迹图', exact: true })
  await expect(sub.getByRole('menuitemcheckbox')).toHaveText([
    /成交量\s*Alt\s*V/,
    /成交笔数\s*Alt\s*T/,
    /Bid × Ask\s*Alt\s*B/,
    /Delta 分布\s*Alt\s*D/,
    /成交量与 Delta/,
  ])
  await expect(sub.getByRole('menuitem', { name: '足迹图设置…' })).toBeVisible()
  await sub.getByRole('menuitemcheckbox', { name: /成交量与 Delta/ }).click()
  await expect.poll(() => engine(page)).toMatchObject({ seriesType: 'footprint', content: 'volumeDelta' })
})
