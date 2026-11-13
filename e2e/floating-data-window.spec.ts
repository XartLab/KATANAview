// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 浮动数据窗、悬停卡与按根着色的图例值（#857）。测试台里模拟行情，时间固定，页面时区 UTC。
// - 浮动数据窗（TradingView Floating data window）：在图上按住左键，光标下方出现数据窗口那一套读数，跟着光标走，松开就收；
//   光标菜单里的「长按显示数值浮窗」关掉它。
// - 悬停卡（OpenMarket Hover card）：指针停在指标的线上或图例的指标行上弹出，写指标名与各条线的值，卡边是指着的那条线的颜色。
// - 按根着色（OpenMarket Legend）：每根颜色不同的线（BOP 柱按正负着色），图例与悬停卡里的值跟着那一根的颜色变。
// 断言的都是用户看得到的：框在哪、写了什么字、什么颜色，跟图例同一根柱上的字是否一样；鼠标都是真实的移动与按键。
// 鼠标要去的位置取自引擎的坐标换算（柱的 x、线在那一根的 y），当答案的字取自图例与柱本身，不读组件的内部状态。

type Layer = { id: string; ref: string; hidden: boolean }

async function openChart(
  page: Page,
  settings: Record<string, unknown> = {},
  { layers = [] as Layer[], toolbar = false } = {},
) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 360,
    toolbar,
    settings: { timeframe: 'M5', ...settings },
    layers,
    time: FIXED_TIME + 210_000,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 30, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

/** 从右数第 back 根柱：开盘时间、按图的价格精度写好的收盘价，和它在页面上的 x、收盘价的 y。 */
const barAt = (page: Page, back: number) =>
  page.evaluate((back) => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - back]
    const box = chart.element.getBoundingClientRect()
    return {
      time: bar.time,
      close: bar.close.toFixed(chart.options().precision!),
      x: box.left + chart.timeToCoordinate(bar.time)!,
      y: box.top + chart.priceToCoordinate(bar.close)!,
    }
  }, back)

/** 指标 layer 的线 key 在从右数第 back 根上的页面坐标（主图或它自己的副图）。 */
const lineAt = (page: Page, layer: string, key: string, back: number) =>
  page.evaluate(
    ({ layer, key, back }) => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const index = bars.length - back
      const study = chart.studyData().find((item) => item.id === layer)!
      const value = study.plots.find((plot) => plot.key === key)!.values[index]!
      const pane = chart.panes().find((item) => item.id === study.pane)!
      const box = chart.element.getBoundingClientRect()
      return {
        value,
        x: box.left + chart.timeToCoordinate(bars[index].time)!,
        y: box.top + pane.top + chart.priceToCoordinate(value, study.pane)!,
        pane: { top: box.top + pane.top, height: pane.height },
      }
    },
    { layer, key, back },
  )

const floating = (page: Page) => page.locator('.kc-floating-data-window')
const card = (page: Page) => page.locator('.kc-hover-card')

/** 浮动数据窗顶上那组：标签 → 字。 */
const floatingRows = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.kc-floating-data-window .kc-dw-body > .kc-dw-rows .kc-dw-row')].map((row) => [
        row.querySelector('dt')!.textContent!,
        row.querySelector('dd')!.textContent!,
      ]),
    ),
  )

/** 图例品种行的「收」。 */
const legendClose = (page: Page) =>
  page.evaluate(() => {
    for (const kv of document.querySelectorAll('.kc-legend-row.is-symbol .kc-legend-kv')) {
      const copy = kv.cloneNode(true) as HTMLElement
      if (copy.querySelector('i')?.textContent !== '收') continue
      copy.querySelector('i')!.remove()
      return copy.textContent
    }
    return null
  })

/** 一个元素看得见：有大小、不透明、visibility 是 visible。 */
const visibleBox = async (page: Page, selector: string) => {
  const look = await page.evaluate((selector) => {
    const element = document.querySelector(selector)
    if (!element) return null
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return { visibility: style.visibility, opacity: Number(style.opacity), ...rect.toJSON() }
  }, selector)
  expect(look).not.toBeNull()
  expect(look!.visibility).toBe('visible')
  expect(look!.opacity).toBeGreaterThan(0.9)
  expect(look!.width).toBeGreaterThan(60)
  expect(look!.height).toBeGreaterThan(30)
  return look!
}

test('floating-data-window: 按住左键出现在光标下方，读十字线那一根，跟着光标走，松开就收', async ({ page }) => {
  await openChart(page)
  const bar = await barAt(page, 15)
  await page.mouse.move(bar.x, bar.y)
  // 点一下（不到长按）不出。
  await page.mouse.down()
  await page.mouse.up()
  // browser-practice-allow fixed-wait: 证明点一下（没到长按的时长）浮窗不出（负向断言；长按是组件里的定时器），没有「没发生」的状态可等
  await page.waitForTimeout(500)
  await expect(floating(page)).toHaveCount(0)

  await page.mouse.down()
  await expect(floating(page)).toBeVisible()
  const box = await visibleBox(page, '.kc-floating-data-window')
  // 在光标下方偏右，不盖住光标。
  expect(box.top).toBeGreaterThan(bar.y)
  expect(box.left).toBeGreaterThan(bar.x)
  expect(box.left - bar.x).toBeLessThan(40)
  // 读的是十字线那一根：收盘跟柱本身、跟图例同一根上的字一样；顶上写品种与周期。
  const rows = await floatingRows(page)
  expect(rows['收盘']).toBe(bar.close)
  expect(rows['收盘']).toBe(await legendClose(page))
  expect(Object.keys(rows)).toEqual(['日期', '时间', '开盘', '最高', '最低', '收盘', '涨跌', '成交量'])
  await expect(floating(page).locator('.kc-fdw-title')).toHaveText('SIM1USDT.P · 5m')

  // 按住往左拖：图真的平移了（可见范围往右挪），浮动数据窗跟着光标走。
  const range = () => page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!.from)
  const before = await range()
  await page.mouse.move(bar.x - 80, bar.y + 20, { steps: 4 })
  await expect.poll(range).toBeGreaterThan(before + 3)
  await expect.poll(async () => (await floating(page).boundingBox())!.x).toBeLessThan(box.left - 60)
  await page.mouse.up()
  await expect(floating(page)).toHaveCount(0)
})

test('floating-data-window: 拿着绘图工具按住不出，在价格轴上按住不出', async ({ page }) => {
  await openChart(page)
  const bar = await barAt(page, 15)
  // 价格轴上按住是拖动缩放：不出浮窗。
  const axis = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const box = chart.element.getBoundingClientRect()
    return { x: box.right - 20, y: box.top + 120 }
  })
  await page.mouse.move(axis.x, axis.y)
  await page.mouse.down()
  // browser-practice-allow fixed-wait: 证明在价格轴上按住超过长按的时长浮窗也不出（负向断言；长按是组件里的定时器），没有「没发生」的状态可等
  await page.waitForTimeout(800)
  await expect(floating(page)).toHaveCount(0)
  await page.mouse.up()

  // 拿起趋势线（绘图栏的工具组）：按住是在画，不出浮窗。
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  // browser-practice-allow fixed-wait: 证明画线工具拿在手里时按住超过长按的时长浮窗也不出（负向断言；长按是组件里的定时器），没有「没发生」的状态可等
  await page.waitForTimeout(800)
  await expect(floating(page)).toHaveCount(0)
  await page.mouse.up()
})

test('floating-data-window: 按住时窗口失焦，浮窗收起', async ({ page }) => {
  await openChart(page)
  const bar = await barAt(page, 15)
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  await expect(floating(page)).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(floating(page)).toHaveCount(0)
  await page.mouse.up()
})

test('floating-data-window: 绘图栏光标菜单里的「长按显示数值浮窗」关掉它，动作经 ctx.dispatch 发出', async ({
  page,
}) => {
  // 绘图栏的「光标」菜单（TradingView 左侧工具栏的 Cursors 菜单）。
  await openChart(page)
  const cursors = page.locator('.kc-drawing-rail button[aria-label^="光标"]')
  await cursors.click()
  const item = page.getByRole('menuitemcheckbox', { name: '长按显示数值浮窗' })
  await expect(item).toHaveAttribute('aria-checked', 'true')
  await item.click()
  expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
    type: 'set',
    key: 'valuesTooltip',
    value: false,
  })
  await page.keyboard.press('Escape')
  // 先等菜单真的收起，再按下鼠标：否则按下会落在正在关的菜单上（并行负载下偶发）。
  await expect(item).toBeHidden()
  const bar = await barAt(page, 15)
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  // browser-practice-allow fixed-wait: 证明关掉「数值提示」之后按住超过长按的时长浮窗不出（负向断言；长按是组件里的定时器），没有「没发生」的状态可等
  await page.waitForTimeout(800)
  await expect(floating(page)).toHaveCount(0)
  await page.mouse.up()

  // 再打开：长按又出来了。
  await cursors.click()
  await expect(item).toHaveAttribute('aria-checked', 'false')
  await item.click()
  expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
    type: 'set',
    key: 'valuesTooltip',
    value: true,
  })
  await page.keyboard.press('Escape')
  await expect(item).toBeHidden()
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  await expect(floating(page)).toBeVisible()
  await page.mouse.up()
})

test('floating-data-window: 指针停在主图指标的线上弹出悬停卡，卡边是那条线的颜色，离开线就收', async ({ page }) => {
  await openChart(page, {}, { layers: [{ id: 'b1', ref: 'bollinger', hidden: false }] })
  const middle = await lineAt(page, 'b1', 'basis', 12)
  await page.mouse.move(middle.x, middle.y)
  await expect(card(page)).toBeVisible()
  const box = await visibleBox(page, '.kc-hover-card')
  expect(box.left).toBeGreaterThan(middle.x)
  await expect(card(page).locator('.kc-hover-card-title')).toHaveText('BB 20 2 收盘 SMA')
  await expect(card(page).locator('dt')).toHaveText(['上轨', '中轨', '下轨'])
  // 值跟图例里那一行（同一根）一样；指着的中轨加粗。
  const legend = page.locator('.kc-legend-row', { hasText: 'BB 20 2 收盘 SMA' }).locator('.kc-legend-kv')
  expect(await card(page).locator('dd').allTextContents()).toEqual(await legend.allTextContents())
  await expect(card(page).locator('.kc-hover-card-row.is-focus dt')).toHaveText('中轨')
  // 卡边的颜色就是中轨的颜色（图例里中轨的字色）。
  const accent = await card(page)
    .locator('.kc-hover-card-body')
    .evaluate((element) => getComputedStyle(element).borderLeftColor)
  const middleColor = await legend.nth(1).evaluate((element) => getComputedStyle(element).color)
  expect(accent).toBe(middleColor)

  // 移到离所有线都远的地方（上轨之上 40px）：卡收起。
  const upper = await lineAt(page, 'b1', 'upper', 12)
  await page.mouse.move(upper.x, upper.y - 40)
  await expect(card(page)).toHaveCount(0)
})

test('floating-data-window: 指针停在图例的指标行上，行下方弹出同一张卡', async ({ page }) => {
  await openChart(page, {}, { layers: [{ id: 'b1', ref: 'bollinger', hidden: false }] })
  const row = page.locator('.kc-legend-row', { hasText: 'BB 20 2 收盘 SMA' })
  const lower = row.locator('.kc-legend-kv').nth(2)
  await lower.hover()
  await expect(card(page)).toBeVisible()
  const rowBox = (await row.boundingBox())!
  const box = await visibleBox(page, '.kc-hover-card')
  expect(box.top).toBeGreaterThanOrEqual(rowBox.y + rowBox.height - 1)
  await expect(card(page).locator('.kc-hover-card-row.is-focus dt')).toHaveText('下轨')
  expect(await card(page).locator('dd').allTextContents()).toEqual(await row.locator('.kc-legend-kv').allTextContents())
})

test('floating-data-window: 按根着色——BOP 的值在图例与悬停卡里跟着那一根的颜色变', async ({ page }) => {
  await openChart(page, {}, { layers: [{ id: 'p1', ref: 'balance-of-power', hidden: false }] })
  // 找一根 BOP 为正、一根为负的柱（模拟行情有涨有跌）。
  const signs = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const values = chart.studyData().find((item) => item.id === 'p1')!.plots[0].values
    const n = values.length
    let up = 0
    let down = 0
    for (let back = 5; back < 40; back += 1) {
      const value = values[n - back]!
      if (!up && value > 0.1) up = back
      if (!down && value < -0.1) down = back
    }
    return { up, down }
  })
  expect(signs.up).toBeGreaterThan(0)
  expect(signs.down).toBeGreaterThan(0)
  const pane = page.locator('.kc-legend.is-pane .kc-legend-kv')

  // 副图里不论远近都指着它：放在副图上沿下面一点，不必贴着柱。
  const up = await lineAt(page, 'p1', 'bop', signs.up)
  await page.mouse.move(up.x, up.pane.top + 6)
  await expect(card(page)).toBeVisible()
  await expect(card(page).locator('.kc-hover-card-title')).toHaveText('BOP')
  const upColor = await pane.evaluate((element) => getComputedStyle(element).color)
  const upAccent = await card(page)
    .locator('.kc-hover-card-body')
    .evaluate((element) => getComputedStyle(element).borderLeftColor)
  expect(await card(page).locator('dd').textContent()).toBe(await pane.textContent())

  const down = await lineAt(page, 'p1', 'bop', signs.down)
  await page.mouse.move(down.x, down.pane.top + 6)
  await expect.poll(() => pane.evaluate((element) => getComputedStyle(element).color)).not.toBe(upColor)
  const downColor = await pane.evaluate((element) => getComputedStyle(element).color)
  await expect
    .poll(() =>
      card(page)
        .locator('.kc-hover-card-body')
        .evaluate((element) => getComputedStyle(element).borderLeftColor),
    )
    .not.toBe(upAccent)
  // 卡边与图例的字是同一个颜色，都是那一根柱的颜色。
  expect(upAccent).toBe(upColor)
  expect(
    await card(page)
      .locator('.kc-hover-card-body')
      .evaluate((element) => getComputedStyle(element).borderLeftColor),
  ).toBe(downColor)
})
