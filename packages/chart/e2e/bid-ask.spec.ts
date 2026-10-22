// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open } from './support'

// 买一、卖一（照 TradingView 的 Bid and Ask lines / labels）：按画布像素断言。线是主画布上一条横着的虚线，标签是价格轴上
// 一个涂着买方 / 卖方色的胶囊；线、标签各自能开关，颜色可设，没有报价时两样都没有。

const BID = '#3c86d8'
const ASK = '#e85a12'

type Region = { x0: number; x1: number; y0: number; y1: number }

/** 主画布上这块区域（CSS 像素）里有几个像素是这种颜色（每个通道差 ≤ 6）。 */
function count(page: Page, color: string, region: Region) {
  return page.evaluate(
    ({ color, region }) => {
      const canvas = document.querySelectorAll('canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const x0 = Math.max(0, Math.round(region.x0 * scale))
      const y0 = Math.max(0, Math.round(region.y0 * scale))
      const width = Math.min(canvas.width, Math.round(region.x1 * scale)) - x0
      const height = Math.min(canvas.height, Math.round(region.y1 * scale)) - y0
      if (width <= 0 || height <= 0) return 0
      const data = canvas.getContext('2d')!.getImageData(x0, y0, width, height).data
      const want = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
      let hits = 0
      for (let at = 0; at < data.length; at += 4)
        if (want.every((value, channel) => Math.abs(data[at + channel] - value) <= 6)) hits++
      return hits
    },
    { color, region },
  )
}

/** 图上有这种颜色的一条横线在这个价（CSS 像素 y 来自 priceToCoordinate）：只看绘图区左边一段，线的上下几像素。 */
async function lineAt(page: Page, color: string, price: number, offset = 0) {
  const y = await page.evaluate((value) => window.harness.chart!.priceToCoordinate(value)!, price)
  return count(page, color, { x0: 0, x1: 150, y0: y - 1.5 + offset, y1: y + 1.5 + offset })
}

/** 价格轴上（最右 40px，只有胶囊和字）这种颜色的像素数，以及它们竖向的平均位置。 */
async function labelPixels(page: Page, color: string) {
  const size = await page.evaluate(() => {
    const rect = document.querySelectorAll('canvas')[0].getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })
  const region = { x0: size.width - 40, x1: size.width, y0: 0, y1: size.height }
  const hits = await count(page, color, region)
  const rows = await page.evaluate(
    ({ color, region }) => {
      const canvas = document.querySelectorAll('canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const x0 = Math.round(region.x0 * scale)
      const width = canvas.width - x0
      const data = canvas.getContext('2d')!.getImageData(x0, 0, width, canvas.height).data
      const want = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
      let sum = 0
      let hits = 0
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < width; x++) {
          const at = (y * width + x) * 4
          if (want.every((value, channel) => Math.abs(data[at + channel] - value) <= 6)) {
            sum += y
            hits++
          }
        }
      return hits ? sum / hits / scale : null
    },
    { color, region },
  )
  return { hits, y: rows }
}

const closeOf = (page: Page) => page.evaluate(() => window.harness.history.at(-1)!.close)

test.beforeEach(async ({ page }) => {
  await open(page, { bidAsk: 'both', maxima: 'off', lastPrice: { line: false, label: 'off' } })
})

test('有报价：两条线画在买一、卖一的价上，价格轴上两个标签（卖一在上、买一在下）', async ({ page }) => {
  const close = await closeOf(page)
  const bid = close - 30
  const ask = close + 30
  await page.evaluate(
    async ([bid, ask]) => {
      window.harness.chart!.setBidAsk({ bid, ask })
      await window.harness.frames(3)
    },
    [bid, ask],
  )
  expect(await page.evaluate(() => window.harness.chart!.bidAsk())).toEqual({ bid, ask })
  // 线在对的价位：那一行有，离开 8px 没有。
  expect(await lineAt(page, BID, bid)).toBeGreaterThan(20)
  expect(await lineAt(page, ASK, ask)).toBeGreaterThan(20)
  for (const offset of [-8, 8]) {
    expect(await lineAt(page, BID, bid, offset)).toBe(0)
    expect(await lineAt(page, ASK, ask, offset)).toBe(0)
  }
  // 颜色不串：买一的价位上没有卖方色。
  expect(await lineAt(page, ASK, bid)).toBe(0)
  expect(await lineAt(page, BID, ask)).toBe(0)
  // 价格轴上两个标签：卖一价高，标签在上。
  const bidLabel = await labelPixels(page, BID)
  const askLabel = await labelPixels(page, ASK)
  expect(bidLabel.hits).toBeGreaterThan(100)
  expect(askLabel.hits).toBeGreaterThan(100)
  expect(askLabel.y!).toBeLessThan(bidLabel.y!)
})

test('线与标签各自能开关；关掉就消失', async ({ page }) => {
  const close = await closeOf(page)
  const bid = close - 30
  const ask = close + 30
  await page.evaluate(
    async ([bid, ask]) => {
      window.harness.chart!.setBidAsk({ bid, ask })
      await window.harness.frames(3)
    },
    [bid, ask],
  )
  const shown = async (mode: 'off' | 'label' | 'line' | 'both') => {
    await page.evaluate(async (bidAsk) => {
      window.harness.chart!.applyOptions({ bidAsk })
      await window.harness.frames(3)
    }, mode)
    return {
      lines: (await lineAt(page, BID, bid)) > 20 && (await lineAt(page, ASK, ask)) > 20,
      noLines: (await lineAt(page, BID, bid)) === 0 && (await lineAt(page, ASK, ask)) === 0,
      labels: (await labelPixels(page, BID)).hits > 100 && (await labelPixels(page, ASK)).hits > 100,
      noLabels: (await labelPixels(page, BID)).hits === 0 && (await labelPixels(page, ASK)).hits === 0,
    }
  }
  expect(await shown('line')).toMatchObject({ lines: true, noLabels: true })
  expect(await shown('label')).toMatchObject({ noLines: true, labels: true })
  expect(await shown('both')).toMatchObject({ lines: true, labels: true })
  expect(await shown('off')).toMatchObject({ noLines: true, noLabels: true })
})

test('颜色可设：改了买方、卖方色，线与标签都换成新的', async ({ page }) => {
  const close = await closeOf(page)
  const bid = close - 30
  const ask = close + 30
  await page.evaluate(
    async ([bid, ask]) => {
      const chart = window.harness.chart!
      chart.setBidAsk({ bid, ask })
      chart.applyOptions({ colors: { bid: '#00cc66', ask: '#cc00cc' } })
      await window.harness.frames(3)
    },
    [bid, ask],
  )
  expect(await lineAt(page, '#00cc66', bid)).toBeGreaterThan(20)
  expect(await lineAt(page, '#cc00cc', ask)).toBeGreaterThan(20)
  expect(await lineAt(page, BID, bid)).toBe(0)
  expect(await lineAt(page, ASK, ask)).toBe(0)
  expect((await labelPixels(page, '#00cc66')).hits).toBeGreaterThan(100)
  expect((await labelPixels(page, '#cc00cc')).hits).toBeGreaterThan(100)
  expect((await labelPixels(page, BID)).hits).toBe(0)
})

test('没有报价不画，也不拿现价顶；报价来了画、换价跟着走、一侧没有只画另一侧、清掉就消失', async ({ page }) => {
  const close = await closeOf(page)
  // 现价线与标签开着：它们照画，买一卖一仍然没有。
  await page.evaluate(async () => {
    window.harness.chart!.applyOptions({ lastPrice: { line: true, label: 'both' } })
    await window.harness.frames(3)
  })
  expect(await page.evaluate(() => window.harness.chart!.bidAsk())).toBeNull()
  expect((await labelPixels(page, BID)).hits).toBe(0)
  expect((await labelPixels(page, ASK)).hits).toBe(0)
  expect(await lineAt(page, BID, close)).toBe(0)
  expect(await lineAt(page, ASK, close)).toBe(0)
  // 只有买一：只画买一。
  await page.evaluate(async (price) => {
    window.harness.chart!.setBidAsk({ bid: price, ask: null })
    await window.harness.frames(3)
  }, close - 30)
  expect(await lineAt(page, BID, close - 30)).toBeGreaterThan(20)
  expect((await labelPixels(page, ASK)).hits).toBe(0)
  // 换价：线跟着新价走，旧价那里没有了。
  await page.evaluate(async (price) => {
    window.harness.chart!.setBidAsk({ bid: price, ask: null })
    await window.harness.frames(3)
  }, close - 60)
  expect(await lineAt(page, BID, close - 60)).toBeGreaterThan(20)
  expect(await lineAt(page, BID, close - 30)).toBe(0)
  // 清掉（断线）：线和标签都没了。
  await page.evaluate(async () => {
    window.harness.chart!.setBidAsk(null)
    await window.harness.frames(3)
  })
  expect(await lineAt(page, BID, close - 60)).toBe(0)
  expect((await labelPixels(page, BID)).hits).toBe(0)
})
