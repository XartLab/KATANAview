// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open } from './support'

// 光标与十字线吸附：三种光标下鼠标指针的样子和画布上画了什么，吸附时横线落在哪一行像素上。
// 在 1.75 倍（用户屏幕）跑。断言的是用户看得到的：指针的 CSS 样式（圆点还要把那张图片解出来读像素）、十字线层画布的不透明像素、
// 横线所在的那一行像素与十字线事件里报的价；不看内部状态。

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

/** 取从右数第 20 根柱的位置：x（相对画布）、开高低收各自的 y（CSS 像素），和它的开高低收价。 */
const barSpot = (page: Page) =>
  page.evaluate((): Spot => {
    const chart = window.harness.chart!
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
  })

/** 鼠标移到画布上 (x, y)（CSS 像素，相对画布），等十字线落定。 */
async function pointAt(page: Page, x: number, y: number) {
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.move(box.x + x, box.y + y)
  await page.evaluate(() => window.harness.frames(3))
}

/** 开始记十字线事件（window.crosshairs）；返回读最近一个事件的函数。 */
async function record(page: Page) {
  await page.evaluate(() => {
    const events: { price: number | null; index: number | null }[] = []
    Object.assign(window, { crosshairs: events })
    window.harness.chart!.subscribeCrosshair((event) => events.push(event))
  })
  return () =>
    page.evaluate(() =>
      (window as unknown as { crosshairs: { price: number | null; index: number | null }[] }).crosshairs.at(-1)!,
    )
}

/** 十字线层整张画布的不透明像素数。 */
const layerInk = (page: Page) =>
  page.evaluate(() => {
    const canvas = window.harness.chart!.element.querySelectorAll('canvas')[1]
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let count = 0
    for (let at = 3; at < data.length; at += 4) if (data[at] > 0) count++
    return count
  })

/** 十字线层上横线所在的那一行（CSS 像素）：绘图区里不透明像素最多的一行；没有横线是 null。价格轴上的标签在绘图区外，不算。 */
const horizontalLineY = (page: Page) =>
  page.evaluate(() => {
    const chart = window.harness.chart!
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
    // 竖线每行只有 1 个像素；横线是 4 实 4 虚的虚线，整个绘图区宽一半左右。
    return best.count > 50 ? best.row / dpr : null
  })

const cursorOf = (page: Page) =>
  page
    .locator('canvas')
    .nth(1)
    .evaluate((canvas) => getComputedStyle(canvas).cursor)

test.beforeEach(async ({ page }) => {
  await open(page)
})

test.describe('三种光标', () => {
  test('十字线：指针是十字，画布上有十字线', async ({ page }) => {
    const spot = await barSpot(page)
    await pointAt(page, spot.x, spot.cy)
    expect(await cursorOf(page)).toBe('crosshair')
    expect(await layerInk(page)).toBeGreaterThan(200)
    expect(await horizontalLineY(page)).not.toBeNull()
  })

  test('箭头：指针是系统箭头，画布上没有十字线', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'hidden' } }))
    const spot = await barSpot(page)
    await pointAt(page, spot.x, spot.cy)
    expect(await cursorOf(page)).toBe('default')
    expect(await layerInk(page)).toBe(0)
  })

  test('圆点：指针是一张圆点图片，画布上没有十字线', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'dot' } }))
    const spot = await barSpot(page)
    await pointAt(page, spot.x, spot.cy)
    expect(await cursorOf(page)).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) 5 5, default$/)
    expect(await layerInk(page)).toBe(0)
  })

  test('圆点的图片能解出来：正中是十字线标签字的颜色，一圈边是标签底色，四角透明', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'dot' } }))
    const spot = await barSpot(page)
    await pointAt(page, spot.x, spot.cy)
    const cursor = await cursorOf(page)
    const pixels = await page.evaluate(async (cursor) => {
      const uri = cursor.match(/^url\("([^"]+)"\)/)![1]
      const image = new Image()
      image.src = uri
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data)
      const colors = window.harness.chart!.options().colors
      return {
        size: [canvas.width, canvas.height],
        centre: at(5, 5),
        // 半径 3.5 的圆加 1.5 宽的边：边在离中心 3.5 ± 0.75 的地方；取正右方 4 像素处。
        ring: at(9, 5),
        corner: at(0, 0),
        text: colors.crosshairLabelText,
        label: colors.crosshairLabel,
      }
    }, cursor)
    const rgb = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16))
    expect(pixels.size).toEqual([11, 11])
    expect(pixels.centre.slice(0, 3)).toEqual(rgb(pixels.text))
    expect(pixels.centre[3]).toBe(255)
    // 边落在像素中间（抗锯齿，不完全不透明，颜色在取整误差内）。
    rgb(pixels.label).forEach((value, k) => expect(Math.abs(pixels.ring[k] - value)).toBeLessThanOrEqual(2))
    expect(pixels.ring[3]).toBeGreaterThan(150)
    expect(pixels.corner[3]).toBe(0)
  })

  test('鼠标停着不动，改光标选项，指针马上换；坐标轴上的指针不受光标影响', async ({ page }) => {
    const spot = await barSpot(page)
    await pointAt(page, spot.x, spot.cy)
    expect(await cursorOf(page)).toBe('crosshair')
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'hidden' } }))
    await expect.poll(() => cursorOf(page)).toBe('default')
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'dot' } }))
    await expect.poll(() => cursorOf(page)).toMatch(/^url\(/)
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'normal' } }))
    await expect.poll(() => cursorOf(page)).toBe('crosshair')

    // 价格轴上不管哪种光标都是上下拖的指针。
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'dot' } }))
    const box = (await page.locator('canvas').nth(1).boundingBox())!
    await page.mouse.move(box.x + box.width - 20, box.y + 100)
    await page.evaluate(() => window.harness.frames(2))
    expect(await cursorOf(page)).toBe('ns-resize')
  })

  test('拖图时是抓手；松手回到所选光标', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'hidden' } }))
    const spot = await barSpot(page)
    const box = (await page.locator('canvas').nth(1).boundingBox())!
    await page.mouse.move(box.x + spot.x, box.y + spot.cy)
    await page.mouse.down()
    await page.mouse.move(box.x + spot.x - 40, box.y + spot.cy)
    expect(await cursorOf(page)).toBe('grabbing')
    await page.mouse.up()
    await expect.poll(() => cursorOf(page)).toBe('default')
  })
})

test.describe('十字线吸附', () => {
  /** 离 y 最近的开高低收（按像素）：{ price, y }。 */
  const nearest = (spot: Spot, y: number) =>
    [
      { price: spot.open, y: spot.oy },
      { price: spot.high, y: spot.hy },
      { price: spot.low, y: spot.ly },
      { price: spot.close, y: spot.cy },
    ].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0]

  /** 最高价上方 gap 像素的位置（够不到上沿就取最低价下方）。 */
  const away = (spot: Spot, gap: number) => (spot.hy - gap > 4 ? spot.hy - gap : spot.ly + gap)

  test('关：横线跟着指针，事件里的价是指针那里的价', async ({ page }) => {
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    await pointAt(page, spot.x, y)
    expect(Math.abs((await horizontalLineY(page))! - y)).toBeLessThan(1.5)
    const price = await page.evaluate((y) => window.harness.chart!.coordinateToPrice(y), y)
    expect((await last()).price).toBeCloseTo(price!, 2)
  })

  test('强：离得再远横线也落在最近的开高低收那一行，事件里的价就是那个价', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { snap: 'strong' } }))
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    const target = nearest(spot, y)
    expect(Math.abs(target.y - y)).toBeGreaterThan(20)
    await pointAt(page, spot.x, y)
    expect(Math.abs((await horizontalLineY(page))! - target.y)).toBeLessThan(1.5)
    expect((await last()).price).toBeCloseTo(target.price, 6)
  })

  test('强：指针换一个位置，吸到另一个价；指针在实体里吸到更近的开或收', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { snap: 'strong' } }))
    const spot = await barSpot(page)
    const last = await record(page)
    // 最低价下面 25 像素吸到最低价；在最高价和最低价之间离开盘价近的一点吸到开盘价或收盘价。
    const below = spot.ly + 25
    await pointAt(page, spot.x, below)
    expect(Math.abs((await horizontalLineY(page))! - spot.ly)).toBeLessThan(1.5)
    expect((await last()).price).toBeCloseTo(spot.low, 6)
    const inBody = (spot.oy + spot.cy) / 2 + (Math.abs(spot.oy - spot.cy) > 4 ? (spot.oy - spot.cy) / 4 : 0)
    const target = nearest(spot, inBody)
    await pointAt(page, spot.x, inBody)
    expect(Math.abs((await horizontalLineY(page))! - target.y)).toBeLessThan(1.5)
    expect((await last()).price).toBeCloseTo(target.price, 6)
  })

  test('弱：靠近（几个像素）才吸，离得远就跟着指针', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { snap: 'weak' } }))
    const spot = await barSpot(page)
    const last = await record(page)
    // 离最高价 4 像素：吸到最高价。
    const near = spot.hy - 4 > 4 ? spot.hy - 4 : spot.hy + 4
    await pointAt(page, spot.x, near)
    const snapped = nearest(spot, near)
    expect(Math.abs((await horizontalLineY(page))! - snapped.y)).toBeLessThan(1.5)
    expect((await last()).price).toBeCloseTo(snapped.price, 6)
    // 离所有开高低收都有 30 像素：跟着指针。
    const far = away(spot, 30)
    await pointAt(page, spot.x, far)
    expect(Math.abs((await horizontalLineY(page))! - far)).toBeLessThan(1.5)
    const price = await page.evaluate((y) => window.harness.chart!.coordinateToPrice(y), far)
    expect((await last()).price).toBeCloseTo(price!, 2)
  })

  test('线类图型只吸收盘价', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ seriesType: 'line', crosshair: { snap: 'strong' } }))
    await page.evaluate(() => window.harness.frames(40))
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    await pointAt(page, spot.x, y)
    expect(Math.abs((await horizontalLineY(page))! - spot.cy)).toBeLessThan(1.5)
    expect((await last()).price).toBeCloseTo(spot.close, 6)
  })

  test('圆点、箭头不画十字线，所以不吸：事件里的价仍是指针那里的价', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { mode: 'dot', snap: 'strong' } }))
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    await pointAt(page, spot.x, y)
    const price = await page.evaluate((y) => window.harness.chart!.coordinateToPrice(y), y)
    expect((await last()).price).toBeCloseTo(price!, 2)
  })

  test('宿主摆的十字线不吸', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { snap: 'strong' } }))
    const spot = await barSpot(page)
    const last = await record(page)
    const y = away(spot, 30)
    const price = (await page.evaluate((y) => window.harness.chart!.coordinateToPrice(y), y))!
    await page.evaluate(([time, price]) => window.harness.chart!.setCrosshair({ time, price }), [
      await page.evaluate(() => window.harness.chart!.mainSeries().bars().at(-20)!.time),
      price,
    ] as const)
    await page.evaluate(() => window.harness.frames(3))
    expect((await last()).price).toBeCloseTo(price, 2)
    expect(Math.abs((await horizontalLineY(page))! - y)).toBeLessThan(1.5)
  })

  test('吸附跟着实时更新：最新一根的开高低收变了，吸到的价跟着变（不停在旧的收盘价上）', async ({ page }) => {
    await page.evaluate(() => window.harness.chart!.applyOptions({ crosshair: { snap: 'strong' } }))
    const last = await record(page)
    const edge = await page.evaluate(() => {
      const chart = window.harness.chart!
      const bar = chart.mainSeries().bars().at(-1)!
      return { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.close)!, close: bar.close }
    })
    // 指针压在最新一根的收盘价上：吸到收盘价。
    await pointAt(page, edge.x, edge.y)
    await expect.poll(async () => (await last()).price).toBeCloseTo(edge.close, 6)
    // 收盘价和最高价一起涨了一截：旧的收盘价不再是这根的任何一个价，吸到的必须是新的开高低收之一。
    const updated = await page.evaluate(() => {
      const chart = window.harness.chart!
      const bar = chart.mainSeries().bars().at(-1)!
      const moved = { ...bar, high: bar.close + 50, close: bar.close + 20 }
      chart.mainSeries().update(moved)
      return [moved.open, moved.high, moved.low, moved.close]
    })
    await expect
      .poll(async () => {
        const { price } = await last()
        return (
          price !== null &&
          updated.some((value) => Math.abs(value - price) < 1e-6) &&
          Math.abs(price - edge.close) > 1e-6
        )
      })
      .toBe(true)
  })
})
