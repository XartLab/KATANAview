// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open, waitFrames } from './support'

// 时间轴标记（XartLab/KATANAview#2189，setTimescaleMarks）：按画布像素断言。标记画在主图最下面、时间轴正上方的 18px 带里，
// 不在 K 线上下；悬停出说明牌；命中给 `mark:time:id`；换一份标记旧的就消失。画在上层画布，读合成后的截图。

const GREEN = '#00e676'
const MAGENTA = '#ff00ff'
const BLUE = '#2979ff'
/** 时间轴的高度（view/chart-view.ts 的 AXIS_HEIGHT）：主图的高 = 容器高 - 它。 */
const AXIS_HEIGHT = 28
const BAND = 18

type Region = { x: number; from: number; to: number; half: number }

/** 合成后的画面里，这块竖条（x ± half，y 从 from 到 to，CSS 像素）里有几个像素是这种颜色（每个通道差 ≤ tolerance；1px 的环与描边在 1 倍屏上被抗锯齿冲淡，那几处放宽到 100）。 */
function count(page: Page, color: string, region: Region, tolerance = 6) {
  return page.evaluate(
    ({ color, region, tolerance }) => {
      const chart = window.harness.chart!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const left = Math.round((region.x - region.half) * scale)
      const top = Math.max(0, Math.round(Math.min(region.from, region.to) * scale))
      const height = Math.max(1, Math.round(Math.abs(region.to - region.from) * scale))
      const data = canvas.getContext('2d')!.getImageData(left, top, Math.round(region.half * 2 * scale), height).data
      const want = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
      let hits = 0
      for (let at = 0; at < data.length; at += 4)
        if (want.every((value, channel) => Math.abs(data[at + channel] - value) <= tolerance)) hits++
      return hits
    },
    { color, region, tolerance },
  )
}

/** 可见范围里靠中间的两根：时间与像素 x，以及主图的高（带的位置由它定）。 */
async function pick(page: Page) {
  return page.evaluate((axis) => {
    const chart = window.harness.chart!
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()!
    const mid = Math.floor((range.from + range.to) / 2)
    const one = (index: number) => ({ time: bars[index].time, x: chart.logicalToCoordinate(index) })
    return { first: one(mid - 8), second: one(mid + 8), pane: chart.element.clientHeight - axis }
  }, AXIS_HEIGHT)
}

test.beforeEach(async ({ page }) => {
  await open(page, { maxima: 'off', lastPrice: { line: false, label: 'off' } })
})

test('圆画在主图最下面的 18px 带里，带上方没有这个颜色；方块也在带里', async ({ page }) => {
  const { first, second, pane } = await pick(page)
  await page.evaluate(
    async ([a, b]) => {
      window.harness.chart!.setTimescaleMarks([
        { id: 'a', time: a, color: '#00e676', shape: 'circle', size: 14, text: '', tooltip: 'a' },
        { id: 'b', time: b, color: '#ff00ff', shape: 'square', size: 12, text: '', tooltip: 'b' },
      ])
      await window.harness.frames(3)
    },
    [first.time, second.time],
  )
  const inBand = (x: number) => ({ x, from: pane - BAND, to: pane, half: 9 })
  const above = (x: number) => ({ x, from: pane - 120, to: pane - BAND - 2, half: 9 })
  // 直径 14 的圆约 150 个像素，方块 144 个：带里有大片，带上方一点没有，别人的颜色不串
  await expect.poll(() => count(page, GREEN, inBand(first.x))).toBeGreaterThan(100)
  await expect.poll(() => count(page, MAGENTA, inBand(second.x))).toBeGreaterThan(100)
  expect(await count(page, GREEN, above(first.x))).toBe(0)
  // browser-practice-allow one-shot-read: 断言「这个颜色没有」，上面的 poll 已等到别的标记画出来，这里读合成后的画面一次
  expect(await count(page, MAGENTA, above(second.x))).toBe(0)
  expect(await count(page, MAGENTA, inBand(first.x))).toBe(0)
})

test('ring 在圆外面多一圈环；hollow 里面不填、只有描边', async ({ page }) => {
  const { first, second, pane } = await pick(page)
  const centre = pane - BAND / 2
  await page.evaluate(
    async ([a, b]) => {
      window.harness.chart!.setTimescaleMarks([
        {
          id: 'a',
          time: a,
          color: '#00e676',
          shape: 'circle',
          size: 12,
          text: '',
          ring: true,
          ringColor: '#2979ff',
          tooltip: '',
        },
        { id: 'b', time: b, color: '#ff00ff', shape: 'circle', size: 14, text: '', hollow: true, tooltip: '' },
      ])
      await window.harness.frames(3)
    },
    [first.time, second.time],
  )
  // 环：圆半径 6，环占 6 到 7，所以蓝色出现在圆的外圈，不在圆心（1px 线放宽容差，见 count）
  const LOOSE = 100
  await expect
    .poll(() => count(page, BLUE, { x: first.x, from: centre - 9, to: centre + 9, half: 9 }, LOOSE))
    .toBeGreaterThan(8)
  expect(await count(page, BLUE, { x: first.x, from: centre - 3, to: centre + 3, half: 3 }, LOOSE)).toBe(0)
  expect(await count(page, GREEN, { x: first.x, from: centre - 3, to: centre + 3, half: 3 })).toBeGreaterThan(20)
  // 空心：描边在外圈有，圆心一点没有
  await expect
    .poll(() => count(page, MAGENTA, { x: second.x, from: centre - 9, to: centre + 9, half: 9 }, LOOSE))
    .toBeGreaterThan(8)
  // browser-practice-allow one-shot-read: 断言「这个颜色没有」，上面的 poll 已等到别的标记画出来，这里读合成后的画面一次
  expect(await count(page, MAGENTA, { x: second.x, from: centre - 3, to: centre + 3, half: 3 }, LOOSE)).toBe(0)
})

test('悬停：落在标记上命中 mark:time:id、光标变手指，出说明牌；移开说明牌消失；hitInfo 给出说明与时间，没有价', async ({
  page,
}) => {
  const { first, pane } = await pick(page)
  await page.evaluate(async (time) => {
    window.harness.chart!.setTimescaleMarks([
      { id: 'a', time, color: '#00e676', shape: 'circle', size: 14, text: '4', tooltip: '2026-11-24 · 4 条\n公告 2' },
    ])
    await window.harness.frames(3)
  }, first.time)
  const box = (await page.locator('#chart').boundingBox())!
  const at = { x: first.x, y: pane - BAND / 2 }
  await page.mouse.move(box.x + at.x + 80, box.y + 40)
  await waitFrames(page, 3)
  const tipPixels = () =>
    page.evaluate(
      ([x, y]) => {
        const chart = window.harness.chart!
        const canvas = chart.screenshot()
        const scale = canvas.width / chart.element.clientWidth
        const data = canvas
          .getContext('2d')!
          .getImageData(
            Math.round((x - 70) * scale),
            Math.round((y - 70) * scale),
            Math.round(140 * scale),
            Math.round(70 * scale),
          ).data
        // 十字线标签色 #2b2823 以 0.96 盖在图上：通道各自靠近它。
        let hits = 0
        for (let at = 0; at < data.length; at += 4)
          if (Math.abs(data[at] - 43) <= 8 && Math.abs(data[at + 1] - 40) <= 8 && Math.abs(data[at + 2] - 35) <= 8)
            hits++
        return hits
      },
      [at.x, at.y],
    )
  const before = await tipPixels()
  await page.mouse.move(box.x + at.x, box.y + at.y)
  await waitFrames(page, 3)
  await expect
    .poll(() => page.evaluate(([x, y]) => window.harness.chart!.hitAt(x, y), [at.x, at.y]))
    .toBe('mark:time:a')
  await expect(page.locator('canvas').nth(1)).toHaveCSS('cursor', 'pointer')
  await expect.poll(() => tipPixels()).toBeGreaterThan(before + 200)
  await expect
    .poll(() => page.evaluate((id) => window.harness.chart!.hitInfo(id), 'mark:time:a'))
    .toEqual({ tooltip: '2026-11-24 · 4 条\n公告 2', value: null, time: first.time })
  await page.mouse.move(box.x + at.x + 80, box.y + 40)
  await waitFrames(page, 3)
  await expect.poll(() => tipPixels()).toBeLessThan(before + 100)
})

test('单击标记：点击事件的 hovered 是它的 id；换一份标记旧的消失、命中也没了', async ({ page }) => {
  const { first, second, pane } = await pick(page)
  const y = pane - BAND / 2
  await page.evaluate(
    async ([a]) => {
      const chart = window.harness.chart!
      const events: (string | null)[] = []
      chart.subscribeClick((event) => events.push(event.hovered))
      Object.assign(window, { clicks: events })
      chart.setTimescaleMarks([
        { id: 'a', time: a, color: '#00e676', shape: 'circle', size: 14, text: '', tooltip: '' },
      ])
      await window.harness.frames(3)
    },
    [first.time],
  )
  const box = (await page.locator('#chart').boundingBox())!
  await page.mouse.click(box.x + first.x, box.y + y)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { clicks: unknown[] }).clicks))
    .toEqual(['mark:time:a'])
  await page.evaluate(async (time) => {
    window.harness.chart!.setTimescaleMarks([
      { id: 'z', time, color: '#ff00ff', shape: 'circle', size: 14, text: '', tooltip: '' },
    ])
    await window.harness.frames(3)
  }, second.time)
  await expect.poll(() => count(page, GREEN, { x: first.x, from: pane - BAND, to: pane, half: 9 })).toBe(0)
  await expect.poll(() => page.evaluate(([x, py]) => window.harness.chart!.hitAt(x, py), [first.x, y])).toBeNull()
  await expect.poll(() => page.evaluate(() => window.harness.chart!.hitInfo('mark:time:a'))).toBeNull()
})

/** 主图的绘图区（CSS 像素，相对图表左上角）：右边是价格轴开始的地方，下边是时间轴的上沿。 */
function plotOf(page: Page) {
  return page.evaluate((axis) => {
    const chart = window.harness.chart!
    // 绘图区的宽可以带小数（价格轴按设备像素量宽）：二分找到 regionAt 从 plot 变成别的那一处，精确到 1/64 px。
    let low = 0
    let high = chart.element.clientWidth
    while (high - low > 1 / 64) {
      const mid = (low + high) / 2
      if (chart.regionAt(mid, 10).kind === 'plot') low = mid
      else high = mid
    }
    return { right: low, bottom: chart.element.clientHeight - axis }
  }, AXIS_HEIGHT)
}

/**
 * 悬停牌在画布上的外框（CSS 像素）：绘图区里十字线标签色（#2b2823，以 0.96 盖在图上）的像素的包围盒；没有是 null。
 * 价格轴、时间轴上的十字线标签也是这个色，所以只扫绘图区。
 */
function tipBox(page: Page, plot: { right: number; bottom: number }) {
  return page.evaluate((plot) => {
    const chart = window.harness.chart!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const width = Math.floor(plot.right * scale)
    const height = Math.floor(plot.bottom * scale)
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    let left = Infinity
    let top = Infinity
    let right = -Infinity
    let bottom = -Infinity
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4
        if (Math.abs(data[at] - 43) > 4 || Math.abs(data[at + 1] - 40) > 4 || Math.abs(data[at + 2] - 35) > 4) continue
        left = Math.min(left, x)
        right = Math.max(right, x + 1)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y + 1)
      }
    if (right < 0) return null
    return { left: left / scale, top: top / scale, right: right / scale, bottom: bottom / scale }
  }, plot)
}

type Rect = { left: number; top: number; right: number; bottom: number }
const intersects = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** 画在绘图区正中那一根上的标记（导航按钮组摆在绘图区水平正中、时间轴上方）。 */
async function centreBar(page: Page) {
  return page.evaluate(() => {
    const chart = window.harness.chart!
    const range = chart.visibleLogicalRange()!
    const bars = chart.mainSeries().bars()
    let index = Math.round((range.from + range.to) / 2)
    const plotMid = chart.element.clientWidth / 2
    // 绘图区正中不一定是可见范围的中点（右边有留白、价格轴）：挑 x 离绘图区中线最近的那一根。
    let best = Infinity
    for (let k = Math.ceil(range.from); k <= Math.floor(range.to) && k < bars.length; k++) {
      const gap = Math.abs(chart.logicalToCoordinate(k) - (plotMid - 30))
      if (gap < best) {
        best = gap
        index = k
      }
    }
    return { time: bars[index].time, x: chart.logicalToCoordinate(index) }
  })
}

test.describe('悬停牌不被盖住、不出绘图区', () => {
  test('导航按钮组（DOM，盖在画布上）显示着时，时间轴标记的悬停牌躲开它，不被盖住下面几行', async ({ page }) => {
    await open(page, { maxima: 'off', lastPrice: { line: false, label: 'off' }, buttons: { navigation: 'always' } })
    const bar = await centreBar(page)
    const plot = await plotOf(page)
    const tooltip = ['2026-11-23 ~ 11-26 · 4 天 · 7 条', '11-23 · 1 条', '11-24 · 4 条', '11-25 · 1 条', '点开逐项看']
    await page.evaluate(
      async ([time, tooltip]) => {
        window.harness.chart!.setTimescaleMarks([
          {
            id: 'a',
            time: time as number,
            color: '#00e676',
            shape: 'circle',
            size: 14,
            text: '7',
            tooltip: tooltip as string[],
          },
        ])
        await window.harness.frames(3)
      },
      [bar.time, tooltip] as const,
    )
    const nav = page.getByRole('toolbar', { name: 'Chart navigation' })
    await expect(nav).toHaveCSS('opacity', '1')
    const box = (await page.locator('#chart').boundingBox())!
    const at = { x: bar.x, y: plot.bottom - BAND / 2 }
    await page.mouse.move(box.x + at.x, box.y + at.y)
    await expect
      .poll(() => page.evaluate(([x, y]) => window.harness.chart!.hitAt(x, y), [at.x, at.y]))
      .toBe('mark:time:a')
    const navBox = (await nav.boundingBox())!
    const navRect = {
      left: navBox.x - box.x,
      top: navBox.y - box.y,
      right: navBox.x - box.x + navBox.width,
      bottom: navBox.y - box.y + navBox.height,
    }
    // 前提：标记正好在按钮组下面（不然这条测不到东西）。
    expect(at.x).toBeGreaterThan(navRect.left)
    expect(at.x).toBeLessThan(navRect.right)
    await expect.poll(() => tipBox(page, plot)).not.toBeNull()
    const tip = (await tipBox(page, plot))!
    expect(tip.bottom - tip.top).toBeGreaterThan(5 * 12)
    expect(intersects(tip, navRect), `牌 ${JSON.stringify(tip)} 与按钮组 ${JSON.stringify(navRect)} 相交`).toBe(false)
  })

  test('绘图区窄（约 170px）时，长说明的悬停牌换行收窄，整块留在绘图区里，右边不被裁', async ({ page }) => {
    await page.setViewportSize({ width: 230, height: 480 })
    await open(page, { maxima: 'off', lastPrice: { line: false, label: 'off' } })
    const plot = await plotOf(page)
    expect(plot.right).toBeLessThan(200)
    const first = await centreBar(page)
    await page.evaluate(async (time) => {
      window.harness.chart!.setTimescaleMarks([
        {
          id: 'a',
          time,
          color: '#00e676',
          shape: 'circle',
          size: 14,
          text: '7',
          tooltip: [
            '2026-11-23 ~ 11-26 · 4 天 · 7 条',
            [{ text: '11-25 · 1 条 · 行业与题材 · 当日 ' }, { text: '−1.26%', color: '#ff00ff', tabular: true }],
          ],
        },
      ])
      await window.harness.frames(3)
    }, first.time)
    const box = (await page.locator('#chart').boundingBox())!
    const at = { x: first.x, y: plot.bottom - BAND / 2 }
    await page.mouse.move(box.x + at.x, box.y + at.y)
    await expect.poll(() => tipBox(page, plot)).not.toBeNull()
    const tip = (await tipBox(page, plot))!
    // 牌左右各留 2px：被绘图区的裁剪截掉时右沿正好贴着绘图区右边。
    expect(tip.left).toBeGreaterThanOrEqual(1)
    expect(tip.right).toBeLessThanOrEqual(plot.right - 1)
    // 带颜色的涨跌数字整段在牌里（没被挤出去）：品红色的像素都在牌的外框里，而且有。
    const digits = await count(
      page,
      MAGENTA,
      { x: (tip.left + tip.right) / 2, from: tip.top, to: tip.bottom, half: (tip.right - tip.left) / 2 },
      60,
    )
    expect(digits).toBeGreaterThan(10)
  })
})
