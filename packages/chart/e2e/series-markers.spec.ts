// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open, waitFrames } from './support'

// 序列标记（#1820，照 Lightweight Charts 的 createSeriesMarkers）：按画布像素断言。标记挂在 K 线时间上，belowBar 在低点之下、
// aboveBar 在高点之上；悬停出说明牌；命中给 `mark:series:id`；换一份标记旧的就消失。画在上层画布，读合成后的截图。

const GREEN = '#00e676'
const MAGENTA = '#ff00ff'

type Region = { x: number; from: number; to: number; half: number }

/** 合成后的画面里，这块竖条（x ± half，y 从 from 到 to，CSS 像素）里有几个像素是这种颜色（每个通道差 ≤ 6）。 */
function count(page: Page, color: string, region: Region) {
  return page.evaluate(
    ({ color, region }) => {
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
        if (want.every((value, channel) => Math.abs(data[at + channel] - value) <= 6)) hits++
      return hits
    },
    { color, region },
  )
}

/**
 * 可见范围里靠中间的两根：序号、时间、高低点，以及它们的像素位置。
 * 箭头会避开相邻 K 线的影线（marker-layout 的 arrowPrice），所以第一根取低点不高于两边的，第二根取高点不低于两边的：
 * 正中是哪一根随字宽变（Linux 1 倍缩放下字宽取整），直接取的话箭头可能被邻柱推到几十像素外。
 * 只比左右各一根：箭头长 8、柱距 8，arrowPrice 看的范围是 floor(4 / 8 + 0.5) = 1 根。
 */
async function pick(page: Page) {
  return page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()!
    const mid = Math.floor((range.from + range.to) / 2)
    const near = (from: number, clear: (at: number, side: number) => boolean) => {
      let best: number | undefined
      const last = Math.min(Math.floor(range.to), bars.length - 1) - 1
      for (let at = Math.max(Math.ceil(range.from), 0) + 1; at <= last; at++)
        if ([-1, 1].every((side) => clear(at, at + side)))
          if (best === undefined || Math.abs(at - from) < Math.abs(best - from)) best = at
      if (best === undefined) throw new Error('可见范围里没有合适的 K 线')
      return best
    }
    const one = (index: number) => ({
      time: bars[index].time,
      high: bars[index].high,
      low: bars[index].low,
      x: chart.logicalToCoordinate(index),
      highY: chart.priceToCoordinate(bars[index].high)!,
      lowY: chart.priceToCoordinate(bars[index].low)!,
    })
    return {
      first: one(near(mid - 8, (at, side) => bars[at].low <= bars[side].low)),
      second: one(near(mid + 8, (at, side) => bars[at].high >= bars[side].high)),
    }
  })
}

test.beforeEach(async ({ page }) => {
  await open(page, { maxima: 'off', lastPrice: { line: false, label: 'off' } })
})

test('belowBar 的箭头画在低点之下、aboveBar 的圆画在高点之上；别的位置没有这个颜色', async ({ page }) => {
  const { first, second } = await pick(page)
  await page.evaluate(
    async ([a, b]) => {
      window.harness.chart!.setSeriesMarkers([
        { id: 'a', time: a, position: 'belowBar', shape: 'arrowUp', color: '#00e676' },
        { id: 'b', time: b, position: 'aboveBar', shape: 'circle', color: '#ff00ff' },
      ])
      await window.harness.frames(3)
    },
    [first.time, second.time],
  )
  // 箭头：低点之下 4px 起、高 8px，竖条取低点之下 2 到 20px。
  await expect
    .poll(() => count(page, GREEN, { x: first.x, from: first.lowY + 2, to: first.lowY + 20, half: 6 }))
    .toBeGreaterThan(20)
  await expect
    .poll(() => count(page, GREEN, { x: first.x, from: first.highY - 20, to: first.highY - 2, half: 6 }))
    .toBe(0)
  // 圆：高点之上。
  expect(
    await count(page, MAGENTA, { x: second.x, from: second.highY - 20, to: second.highY - 2, half: 6 }),
  ).toBeGreaterThan(20)
  await expect
    .poll(() => count(page, MAGENTA, { x: second.x, from: second.lowY + 2, to: second.lowY + 20, half: 6 }))
    .toBe(0)
  // 颜色不串。
  await expect
    .poll(() => count(page, MAGENTA, { x: first.x, from: first.lowY + 2, to: first.lowY + 20, half: 6 }))
    .toBe(0)
})

test('悬停：落在标记上命中 mark:series:id、光标变手指，出说明牌；移开说明牌消失；hitInfo 给出说明、价与时间', async ({
  page,
}) => {
  const { first } = await pick(page)
  await page.evaluate(async (time) => {
    window.harness.chart!.setSeriesMarkers([
      { id: 'a', time, position: 'belowBar', shape: 'arrowUp', color: '#00e676', tooltip: 'Engulfing · Bullish' },
    ])
    await window.harness.frames(3)
  }, first.time)
  const box = (await page.locator('#chart').boundingBox())!
  const at = { x: first.x, y: first.lowY + 8 }
  // 先把指针放在标记旁边（同一根的影线上方），记下这一块的画面，再移到标记上比。
  await page.mouse.move(box.x + at.x, box.y + first.highY - 30)
  await waitFrames(page, 3)
  const before = await count(page, '#2b2823', { x: at.x, from: first.lowY - 60, to: first.lowY + 40, half: 70 })
  await page.mouse.move(box.x + at.x, box.y + at.y)
  await waitFrames(page, 3)
  await expect
    .poll(() => page.evaluate(([x, y]) => window.harness.chart!.hitAt(x, y), [at.x, at.y]))
    .toBe('mark:series:a')
  await expect(page.locator('canvas').nth(1)).toHaveCSS('cursor', 'pointer')
  // 说明牌：十字线标签色（半透明盖在图上）的底，在标记旁边出现大片。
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
            Math.round((y - 60) * scale),
            Math.round(140 * scale),
            Math.round(100 * scale),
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
  const shown = await tipPixels()
  expect(shown).toBeGreaterThan(before + 200)
  await expect
    .poll(() => page.evaluate((id) => window.harness.chart!.hitInfo(id), 'mark:series:a'))
    .toEqual({
      tooltip: 'Engulfing · Bullish',
      value: first.low,
      time: first.time,
    })
  await page.mouse.move(box.x + at.x + 60, box.y + first.highY - 30)
  await waitFrames(page, 3)
  await expect.poll(() => tipPixels()).toBeLessThan(shown - 200)
})

test('单击标记：点击事件的 hovered 是它的 id；换一份标记旧的消失、命中也没了', async ({ page }) => {
  const { first, second } = await pick(page)
  await page.evaluate(
    async ([a]) => {
      const chart = window.harness.chart!
      const events: (string | null)[] = []
      chart.subscribeClick((event) => events.push(event.hovered))
      Object.assign(window, { clicks: events })
      chart.setSeriesMarkers([{ id: 'a', time: a, position: 'belowBar', shape: 'square', color: '#00e676' }])
      await window.harness.frames(3)
    },
    [first.time, second.time],
  )
  const box = (await page.locator('#chart').boundingBox())!
  await page.mouse.click(box.x + first.x, box.y + first.lowY + 8)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { clicks: unknown[] }).clicks))
    .toEqual(['mark:series:a'])
  await page.evaluate(async (time) => {
    window.harness.chart!.setSeriesMarkers([{ id: 'z', time, position: 'aboveBar', shape: 'circle', color: '#ff00ff' }])
    await window.harness.frames(3)
  }, second.time)
  await expect
    .poll(() => count(page, GREEN, { x: first.x, from: first.lowY + 2, to: first.lowY + 20, half: 6 }))
    .toBe(0)
  await expect
    .poll(() => page.evaluate(([x, y]) => window.harness.chart!.hitAt(x, y), [first.x, first.lowY + 8]))
    .toBeNull()
  await expect.poll(() => page.evaluate(() => window.harness.chart!.hitInfo('mark:series:a'))).toBeNull()
})

test('命中优先级：同一处有成交箭头式的可画层（normal，后挂）时，命中给它，不给序列标记', async ({ page }) => {
  const { first } = await pick(page)
  await page.evaluate(async (time) => {
    const chart = window.harness.chart!
    chart.setSeriesMarkers([{ id: 'a', time, position: 'belowBar', shape: 'arrowUp', color: '#00e676' }])
    // 模拟成交箭头：normal 层、挂在序列标记之后，整块窗格都命中，id 前缀 fill:。
    chart.attachPrimitive({ hitTest: () => ({ id: 'fill:1' }) })
    await window.harness.frames(3)
  }, first.time)
  await expect
    .poll(() => page.evaluate(([x, y]) => window.harness.chart!.hitAt(x, y), [first.x, first.lowY + 8]))
    .toBe('fill:1')
})
