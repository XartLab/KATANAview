// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel, openSettingsTab } from './support'
import { waitFrames } from './settle'

// 图表面板的光标与磁吸（#209）：用户真会点的入口——绘图栏的「光标」菜单与「磁吸」菜单——改设置，再用真实的鼠标指到图上，
// 断言用户看得到的：绘图区的鼠标指针样式、十字线层画布上画了什么、横线落在哪一行像素上。没有截图对比（基线要在官方镜像里生成）。

const ID = 'harness'

async function openChart(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 560,
    height: 300,
    settings: { timeframe: 'M1', ...settings },
  })
  await page.waitForFunction((id) => (window.panelHarness.chart(id)?.mainSeries().bars().length ?? 0) > 40, ID, {
    timeout: 20_000,
  })
  await settle(page)
}

const settle = (page: Page) => page.evaluate(() => window.panelHarness.settle())

/** 绘图栏上的菜单：点开触发钮（名字以 prefix 开头），选名字叫 item 的那一项。 */
async function pickFromRail(page: Page, prefix: string, item: string) {
  await page.locator(`.kc-drawing-rail button[aria-label^="${prefix}"]`).click()
  await page.getByRole('menuitemcheckbox', { name: item }).click()
  await settle(page)
}

type Spot = {
  x: number
  hy: number
  ly: number
  oy: number
  cy: number
  high: number
  low: number
  open: number
  close: number
}

/** 从右数第 20 根柱的位置：x、开高低收各自的 y（CSS 像素，相对画布）和价。 */
const barSpot = (page: Page) =>
  page.evaluate((id): Spot => {
    const chart = window.panelHarness.chart(id)!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 20]
    const y = (price: number) => chart.priceToCoordinate(price)!
    return {
      x: chart.timeToCoordinate(bar.time)!,
      hy: y(bar.high),
      ly: y(bar.low),
      oy: y(bar.open),
      cy: y(bar.close),
      high: bar.high,
      low: bar.low,
      open: bar.open,
      close: bar.close,
    }
  }, ID)

/** 鼠标移到图的画布上 (x, y)，等十字线落定；返回十字线事件里最近报的价。 */
async function pointAt(page: Page, x: number, y: number) {
  const box = await page.evaluate((id) => {
    const rect = window.panelHarness.chart(id)!.element.querySelectorAll('canvas')[1].getBoundingClientRect()
    return { left: rect.left, top: rect.top }
  }, ID)
  await page.mouse.move(box.left + x, box.top + y)
  await waitFrames(page, 6)
  await settle(page)
}

/** 开始记十字线事件；返回读最近一个事件的价的函数。 */
async function record(page: Page) {
  await page.evaluate((id) => {
    const events: { price: number | null }[] = []
    Object.assign(window, { crosshairs: events })
    window.panelHarness.chart(id)!.subscribeCrosshair((event) => events.push(event))
  }, ID)
  return () =>
    page.evaluate(
      () => (window as unknown as { crosshairs: { price: number | null }[] }).crosshairs.at(-1)?.price ?? null,
    )
}

/** 图例里「收」的读数（用户看到的那几个字：数字滚动时旧字还留在 DOM 里，是 aria-hidden 的，不算）。 */
const legendClose = (page: Page) =>
  page.evaluate(() => {
    const values = document.querySelectorAll('#pane .kc-legend-row.is-symbol .kc-legend-kv.is-value')
    const row = Array.from(values).find((item) => item.querySelector('i')?.textContent === '收')
    return row
      ? Array.from(row.querySelectorAll('.k-roll-slot'))
          .map((slot) => slot.lastElementChild?.textContent)
          .join('')
      : ''
  })

const cursorOf = (page: Page) =>
  page.evaluate(
    (id) => getComputedStyle(window.panelHarness.chart(id)!.element.querySelectorAll('canvas')[1]).cursor,
    ID,
  )

/** 十字线层整张画布的不透明像素数。 */
const layerInk = (page: Page) =>
  page.evaluate((id) => {
    const canvas = window.panelHarness.chart(id)!.element.querySelectorAll('canvas')[1]
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let count = 0
    for (let at = 3; at < data.length; at += 4) if (data[at] > 0) count++
    return count
  }, ID)

/** 横线所在的那一行（CSS 像素）：绘图区里不透明像素最多的一行；没有横线是 null。 */
const horizontalLineY = (page: Page) =>
  page.evaluate((id) => {
    const chart = window.panelHarness.chart(id)!
    const canvas = chart.element.querySelectorAll('canvas')[1]
    const dpr = canvas.width / canvas.getBoundingClientRect().width
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    const main = chart.panes()[0]
    const plot = Math.floor((canvas.getBoundingClientRect().width - 100) * dpr)
    let best = { row: -1, count: 0 }
    for (let row = Math.floor(main.top * dpr); row < Math.floor((main.top + main.height) * dpr); row++) {
      let count = 0
      for (let column = 0; column < plot; column++) if (data[(row * width + column) * 4 + 3] > 0) count++
      if (count > best.count) best = { row, count }
    }
    return best.count > 50 ? best.row / dpr : null
  }, ID)

const nearest = (spot: Spot, y: number) =>
  [
    { price: spot.open, y: spot.oy },
    { price: spot.high, y: spot.hy },
    { price: spot.low, y: spot.ly },
    { price: spot.close, y: spot.cy },
  ].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0]

/** 最高价上方 gap 像素（够不着就取最低价下方）。 */
const away = (spot: Spot, gap: number) => (spot.hy - gap > 4 ? spot.hy - gap : spot.ly + gap)

test.describe('光标', () => {
  test('默认是十字线：指针是十字，画布上有十字线，横线跟着指针（外观不变）', async ({ page }) => {
    await openChart(page)
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    await pointAt(page, spot.x, y)
    expect(await cursorOf(page)).toBe('crosshair')
    expect(await layerInk(page)).toBeGreaterThan(200)
    expect(Math.abs((await horizontalLineY(page))! - y)).toBeLessThan(1.5)
    const price = await page.evaluate(
      ([id, y]) => window.panelHarness.chart(id as string)!.coordinateToPrice(y as number),
      [ID, y],
    )
    expect((await last())!).toBeCloseTo(price!, 2)
  })

  test('从绘图栏的光标菜单选圆点、箭头、十字线：指针与画布随之变', async ({ page }) => {
    await openChart(page)
    const spot = await barSpot(page)

    await pickFromRail(page, '光标：', '圆点')
    await pointAt(page, spot.x, spot.cy)
    expect(await cursorOf(page)).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) 5 5, default$/)
    expect(await layerInk(page)).toBe(0)

    await pickFromRail(page, '光标：', '箭头')
    // 鼠标停在原处没动，选项改了，指针马上换。
    await expect.poll(() => cursorOf(page)).toBe('default')
    expect(await layerInk(page)).toBe(0)

    await pickFromRail(page, '光标：', '十字线')
    await pointAt(page, spot.x + 3, spot.cy)
    expect(await cursorOf(page)).toBe('crosshair')
    expect(await layerInk(page)).toBeGreaterThan(200)
  })

  test('圆点、箭头光标下图例仍读指到的那根柱，鼠标走了回到最新一根', async ({ page }) => {
    for (const cursor of ['dot', 'arrow']) {
      await openChart(page, { cursor })
      const spot = await barSpot(page)
      const latest = await legendClose(page)
      const expected = await page.evaluate(
        ([id, close]) => (close as number).toFixed(window.panelHarness.chart(id as string)!.options().precision!),
        [ID, spot.close],
      )
      // 要有区别：指到的那根的收盘价跟最新一根的不同，读数变了才说明图例真的跟着。
      expect(expected).not.toBe(latest)
      await pointAt(page, spot.x, spot.cy)
      await expect.poll(() => legendClose(page)).toBe(expected)
      await page.mouse.move(2, 2)
      await expect.poll(() => legendClose(page)).toBe(latest)
    }
  })
})

test.describe('磁吸（十字线吸附）', () => {
  test('从绘图栏的磁吸菜单选强：离得再远横线也落在最近的开高低收上', async ({ page }) => {
    await openChart(page)
    await pickFromRail(page, '磁吸：', '强：一律吸到 OHLC')
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    const target = nearest(spot, y)
    expect(Math.abs(target.y - y)).toBeGreaterThan(20)
    await pointAt(page, spot.x, y)
    expect(Math.abs((await horizontalLineY(page))! - target.y)).toBeLessThan(1.5)
    expect((await last())!).toBeCloseTo(target.price, 6)
  })

  test('弱：靠近才吸，离得远跟着指针', async ({ page }) => {
    await openChart(page, { magnet: 'weak' })
    const spot = await barSpot(page)
    const near = spot.hy - 4 > 4 ? spot.hy - 4 : spot.hy + 4
    await pointAt(page, spot.x, near)
    const snapped = nearest(spot, near)
    expect(Math.abs((await horizontalLineY(page))! - snapped.y)).toBeLessThan(1.5)
    const far = away(spot, 30)
    await pointAt(page, spot.x, far)
    expect(Math.abs((await horizontalLineY(page))! - far)).toBeLessThan(1.5)
  })

  test('磁吸再改回关：横线又跟着指针', async ({ page }) => {
    await openChart(page, { magnet: 'strong' })
    const spot = await barSpot(page)
    const y = away(spot, 30)
    await pointAt(page, spot.x, y)
    expect(Math.abs((await horizontalLineY(page))! - nearest(spot, y).y)).toBeLessThan(1.5)
    await pickFromRail(page, '磁吸：', '关')
    await pointAt(page, spot.x + 3, y)
    expect(Math.abs((await horizontalLineY(page))! - y)).toBeLessThan(1.5)
  })

  test('光标是圆点时磁吸不起作用（没有十字线可吸）', async ({ page }) => {
    await openChart(page, { magnet: 'strong', cursor: 'dot' })
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    await pointAt(page, spot.x, y)
    const price = await page.evaluate(
      ([id, y]) => window.panelHarness.chart(id as string)!.coordinateToPrice(y as number),
      [ID, y],
    )
    expect((await last())!).toBeCloseTo(price!, 2)
    expect(await layerInk(page)).toBe(0)
  })
})

test('设置 › 绘图的「磁吸范围」只在磁吸选弱时能改', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1400, height: 700, toolbar: true, settingsDock: true })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '绘图')
  const radius = page.locator('.kc-dock').getByRole('spinbutton', { name: '磁吸范围' })
  await expect(radius).toHaveValue('50')
  await expect(radius).toBeDisabled()
  await page.locator('.kc-dock').getByRole('combobox', { name: '磁吸' }).click()
  await page.getByRole('option', { name: '弱' }).click()
  await expect(radius).toBeEnabled()
  await radius.fill('20')
  await expect(radius).toHaveValue('20')
  await page.locator('.kc-dock').getByRole('combobox', { name: '磁吸' }).click()
  await page.getByRole('option', { name: '强' }).click()
  await expect(radius).toBeDisabled()
  await expect(radius).toHaveValue('20')
})

test('设置 › 绘图的「吸附到指标」默认关，磁吸关着灰掉，开了磁吸才能开', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1400, height: 700, toolbar: true, settingsDock: true })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '绘图')
  const snap = page.locator('.kc-dock').getByRole('switch', { name: '吸附到指标' })
  await expect(snap).not.toBeChecked()
  await expect(snap).toBeDisabled()
  await page.locator('.kc-dock').getByRole('combobox', { name: '磁吸' }).click()
  await page.getByRole('option', { name: '强' }).click()
  await expect(snap).toBeEnabled()
  await snap.click()
  await expect(snap).toBeChecked()
  await page.locator('.kc-dock').getByRole('combobox', { name: '磁吸' }).click()
  await page.getByRole('option', { name: '关' }).click()
  await expect(snap).toBeDisabled()
  await expect(snap).toBeChecked()
})
