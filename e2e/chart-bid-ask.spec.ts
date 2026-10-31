// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { simDepth } from '../packages/market/src/sim/depth'
import { simInstrumentByRef } from '../packages/market/src/sim/sim-market'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 图上的买一、卖一（#196）：设置 › 价格轴「Bid 和 Ask」打开后，图订阅这个品种的实时盘口，把最优买卖价画成两条横线，价格轴上各一个标签。
// 按画布像素断言（线、标签的颜色在对的位置）。模拟盘口是时间的纯函数：固定时刻下的最优价从模拟市场算出来，对照图收到的价。
// 模拟品种的买卖价差只有几个最小价位，在图上不到一个像素，两条线会叠成一条（后画的卖一盖住买一），分不出各自的颜色与位置：
// 量线的位置、颜色时，等盘口的价到了以后，再往图里给一组拉开的价（买一低 100、卖一高 100）。
// 像素一律轮询着断言：改了设置、给了价之后，设置经 React 的 effect 落到图上、图再画一帧，负载高时比固定的几帧晚。

type Region = { x0: number; x1: number; y0: number; y1: number }

const book = simDepth(simInstrumentByRef(SIM1)!, FIXED_TIME)
const BID = book.bids[0].price
const ASK = book.asks[0].price
/** 拉开的一对价：买一比盘口低 100，卖一比盘口高 100（SIM1 的图上各差十几个像素）。 */
const LOW = BID - 100
const HIGH = ASK + 100

async function openChart(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, settings, width: 640, height: 360 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await page.evaluate(() => window.panelHarness.settle())
}

const frames = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })

const bidAsk = (page: Page) => page.evaluate(() => window.panelHarness.chart()!.bidAsk())

/** 往图里给一组拉开的价（盘口的价到了以后）：模拟盘口不再推变化，这组价留在图上。 */
async function spread(page: Page) {
  await page.evaluate(([bid, ask]) => window.panelHarness.chart()!.setBidAsk({ bid, ask }), [LOW, HIGH])
  await frames(page)
}

async function change(page: Page, patch: Record<string, string | string[]>) {
  await page.evaluate((next) => window.panelHarness.settings(next), patch)
  await frames(page)
}

/** 主题里买方、卖方的颜色（--bid、--ask）：默认颜色走 token，测试从页面上读，不写死。 */
const tokens = (page: Page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    return { bid: style.getPropertyValue('--bid').trim(), ask: style.getPropertyValue('--ask').trim() }
  })

/** 主画布上这块区域（CSS 像素）里有几个像素是这种颜色（#rrggbb，每个通道差 ≤ 6）。 */
function count(page: Page, color: string, region: Region) {
  return page.evaluate(
    ({ color, region }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('.kc-live-chart canvas')!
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

/** 绘图区左边 150px 里、这个价那一行（再往下挪 offset 像素）上下 1.5px 内这种颜色的像素数：虚线，有线就有几十个。 */
async function lineAt(page: Page, color: string, price: number, offset = 0) {
  const y = await page.evaluate((value) => window.panelHarness.chart()!.priceToCoordinate(value)!, price)
  return count(page, color, { x0: 0, x1: 150, y0: y + offset - 1.5, y1: y + offset + 1.5 })
}

/** 价格轴上（最右 40px，只有胶囊和字）这种颜色的像素数。 */
async function labelAt(page: Page, color: string) {
  const size = await page.evaluate(() => {
    const rect = document.querySelector('.kc-live-chart canvas')!.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })
  return count(page, color, { x0: size.width - 40, x1: size.width, y0: 0, y1: size.height })
}

test('chart-bid-ask-default-off', async ({ page }) => {
  // 默认关：不订阅盘口，图上没有买一卖一的线和标签。
  await openChart(page)
  const color = await tokens(page)
  await frames(page)
  expect(await bidAsk(page)).toBeNull()
  await spread(page)
  await expect.poll(() => lineAt(page, color.bid, LOW)).toBe(0)
  await expect.poll(() => lineAt(page, color.ask, HIGH)).toBe(0)
  await expect.poll(() => labelAt(page, color.bid)).toBe(0)
  await expect.poll(() => labelAt(page, color.ask)).toBe(0)
})

test('chart-bid-ask-lines-and-labels', async ({ page }) => {
  // 打开：图拿到的是盘口的最优买卖价（跟模拟盘口对得上），价格轴上两个标签，默认色是主题的买方、卖方色；
  // 两条线各在自己那个价的那一行上，别处没有。
  await openChart(page, { bidAsk: ['value', 'line'] })
  const color = await tokens(page)
  expect(color.bid).toMatch(/^#[0-9a-f]{6}$/i)
  expect(ASK).toBeGreaterThan(BID)
  await expect.poll(() => bidAsk(page)).toEqual({ bid: BID, ask: ASK })
  await expect.poll(() => labelAt(page, color.bid)).toBeGreaterThan(100)
  await expect.poll(() => labelAt(page, color.ask)).toBeGreaterThan(100)
  await spread(page)
  await expect.poll(() => lineAt(page, color.bid, LOW)).toBeGreaterThan(20)
  await expect.poll(() => lineAt(page, color.ask, HIGH)).toBeGreaterThan(20)
  for (const offset of [-8, 8]) {
    await expect.poll(() => lineAt(page, color.bid, LOW, offset)).toBe(0)
    await expect.poll(() => lineAt(page, color.ask, HIGH, offset)).toBe(0)
  }
  await expect.poll(() => lineAt(page, color.bid, HIGH)).toBe(0)
  await expect.poll(() => lineAt(page, color.ask, LOW)).toBe(0)
})

test('chart-bid-ask-toggle', async ({ page }) => {
  // 线、标签各自能开关；关成「关」就不再订阅盘口、图上的价摘掉；再打开，盘口的价又回来。
  await openChart(page, { bidAsk: ['value', 'line'] })
  const color = await tokens(page)
  await expect.poll(() => bidAsk(page)).toEqual({ bid: BID, ask: ASK })
  await spread(page)
  await change(page, { bidAsk: ['line'] })
  await expect.poll(() => lineAt(page, color.bid, LOW)).toBeGreaterThan(20)
  await expect.poll(() => labelAt(page, color.bid)).toBe(0)
  await change(page, { bidAsk: ['value'] })
  await expect.poll(() => lineAt(page, color.bid, LOW)).toBe(0)
  await expect.poll(() => labelAt(page, color.bid)).toBeGreaterThan(100)
  await change(page, { bidAsk: [] })
  await expect.poll(() => lineAt(page, color.bid, LOW)).toBe(0)
  await expect.poll(() => labelAt(page, color.bid)).toBe(0)
  await expect.poll(() => bidAsk(page)).toBeNull()
  await change(page, { bidAsk: ['value', 'line'] })
  await expect.poll(() => bidAsk(page)).toEqual({ bid: BID, ask: ASK })
  await expect.poll(() => labelAt(page, color.bid)).toBeGreaterThan(100)
})

test('chart-bid-ask-colors', async ({ page }) => {
  // 颜色可设：设置里改了买一、卖一的颜色，线和标签都换成新色，主题色没有了；改回留空又用主题色。
  await openChart(page, { bidAsk: ['value', 'line'], bidColor: '#00cc66', askColor: '#cc00cc' })
  const color = await tokens(page)
  await expect.poll(() => bidAsk(page)).toEqual({ bid: BID, ask: ASK })
  await spread(page)
  await expect.poll(() => lineAt(page, '#00cc66', LOW)).toBeGreaterThan(20)
  await expect.poll(() => lineAt(page, '#cc00cc', HIGH)).toBeGreaterThan(20)
  await expect.poll(() => labelAt(page, '#00cc66')).toBeGreaterThan(100)
  await expect.poll(() => labelAt(page, '#cc00cc')).toBeGreaterThan(100)
  await expect.poll(() => lineAt(page, color.bid, LOW)).toBe(0)
  await expect.poll(() => lineAt(page, color.ask, HIGH)).toBe(0)
  await expect.poll(() => labelAt(page, color.bid)).toBe(0)
  await change(page, { bidColor: '#ffaa00', askColor: '' })
  await expect.poll(() => lineAt(page, '#ffaa00', LOW)).toBeGreaterThan(20)
  await expect.poll(() => lineAt(page, '#00cc66', LOW)).toBe(0)
  await expect.poll(() => lineAt(page, color.ask, HIGH)).toBeGreaterThan(20)
})
