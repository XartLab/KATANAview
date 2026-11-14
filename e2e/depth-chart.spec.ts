// SPDX-License-Identifier: AGPL-3.0-only
import { createSimFeed } from '@katanaview/market/sim'
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { formatQuantity } from '@katanaview/ui/quant'
import { paneChange, paneShot } from './pane-pixels'
import { openViaService, startService } from './service-feed-support'
import { SIM1, openPanel } from './support'

// 深度曲线：2026-10-08 03:20 UTC 这一刻 SIM1 的盘口（模拟盘口是时间的纯函数，时间固定时不动）。
// 期望值从同一本盘口（createSimFeed 在同一时刻的快照）另算：中间价、±10 / ±25 bp 里的买卖量、指针处的累计量，不拿被测的函数当答案。
// 画布交给了离屏线程，像素只能从截图里读：数买色、卖色在中间价左右两半各有多少。

const AT = Date.UTC(2026, 9, 8, 3, 20)
/** 图右边量刻度那一栏的宽（depth-chart-draw.ts 的 AXIS_WIDTH）。 */
const AXIS_WIDTH = 56
/** 每侧取最近多少档来画（depth-chart-model.ts 的 MAX_LEVELS）。 */
const LEVELS = 100

type Level = { price: number; amount: number }

async function fixtureBook() {
  let book: { bids: Level[]; asks: Level[] } | null = null
  const feed = createSimFeed({ now: () => AT, every: () => () => {} })
  feed.subscribeDepth!({ symbol: SIM1 }, (update) => {
    book = { bids: update.bids, asks: update.asks }
  })()
  const { bids, asks } = book!
  return {
    bids: [...bids].sort((a, b) => b.price - a.price),
    asks: [...asks].sort((a, b) => a.price - b.price),
  }
}

/** 页面里 :root 的颜色 token 换成 [r, g, b]。 */
const token = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim()
    const probe = document.createElement('canvas').getContext('2d')!
    probe.fillStyle = value
    probe.fillRect(0, 0, 1, 1)
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data
    return [r, g, b] as [number, number, number]
  }, name)

/** 画布里跟 color 相差不超过 tolerance（三个通道差的和）的像素个数与最上面那个的纵坐标（CSS 像素），限定在 box（CSS 像素）里。 */
async function colorHits(
  page: Page,
  color: [number, number, number],
  box: { x0: number; x1: number },
  tolerance = 60,
): Promise<{ hits: number; top: number }> {
  const shot = await page.locator('.kc-depth-canvas').screenshot()
  return page.evaluate(
    async ({ png, color, box, tolerance }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const scale = window.devicePixelRatio
      const x0 = Math.max(0, Math.round(box.x0 * scale))
      const x1 = Math.min(bitmap.width, Math.round(box.x1 * scale))
      if (x1 <= x0) return { hits: 0, top: Infinity }
      const data = ctx.getImageData(x0, 0, x1 - x0, bitmap.height).data
      let hits = 0
      let top = Infinity
      for (let at = 0; at < data.length; at += 4)
        if (
          Math.abs(data[at] - color[0]) + Math.abs(data[at + 1] - color[1]) + Math.abs(data[at + 2] - color[2]) <
          tolerance
        ) {
          hits += 1
          top = Math.min(top, Math.floor(at / 4 / (x1 - x0)) / scale)
        }
      return { hits, top }
    },
    { png: shot.toString('base64'), color, box, tolerance },
  )
}

async function ready(page: Page) {
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator('.kc-depth-band')).toHaveCount(2)
  await page.evaluate(() => window.panelHarness.settle())
}

const bandText = (page: Page, band: number, field: string) =>
  page.locator(`.kc-depth-band[data-band="${band}"] [data-field="${field}"] span`).last()

test('depth-chart', async ({ page }) => {
  await openPanel(page, { kind: 'depthChart', height: 360, time: AT })
  await ready(page)
  // 中间价居中（两边窗口一样宽）：左半只有买色的线，右半只有卖色的线，互不串色。
  const canvas = (await page.locator('.kc-depth-canvas').boundingBox())!
  const right = canvas.width - AXIS_WIDTH
  const middle = right / 2
  const bid = await token(page, '--bid')
  const ask = await token(page, '--ask')
  await expect.poll(async () => (await colorHits(page, bid, { x0: 0, x1: middle - 3 })).hits).toBeGreaterThan(150)
  await expect
    .poll(async () => (await colorHits(page, ask, { x0: middle + 3, x1: canvas.width - AXIS_WIDTH })).hits)
    .toBeGreaterThan(150)
  expect((await colorHits(page, ask, { x0: 0, x1: middle - 3 })).hits).toBe(0)
  expect((await colorHits(page, bid, { x0: middle + 3, x1: canvas.width - AXIS_WIDTH })).hits).toBe(0)
  // 线是累计的：窗口最外一档上，买线、卖线的高度等于窗口里的累计总量在纵轴上的位置（纵轴上端是两边较大的累计再留一成）。
  const { bids, asks } = await fixtureBook()
  const center = (bids[0].price + asks[0].price) / 2
  const reach = Math.min(center - bids[LEVELS - 1].price, asks[LEVELS - 1].price - center)
  const total = (levels: Level[], inside: (price: number) => boolean) =>
    levels.slice(0, LEVELS).reduce((sum, level) => (inside(level.price) ? sum + level.amount : sum), 0)
  const bidTotal = total(bids, (price) => price >= center - reach)
  const askTotal = total(asks, (price) => price <= center + reach)
  const scaleTop = Math.max(bidTotal, askTotal) * 1.1
  const plotTop = 8
  const plotBottom = canvas.height - 20
  const yOf = (value: number) => plotTop + (1 - value / scaleTop) * (plotBottom - plotTop)
  expect(Math.abs((await colorHits(page, bid, { x0: 0, x1: 6 })).top - yOf(bidTotal))).toBeLessThan(3)
  expect(Math.abs((await colorHits(page, ask, { x0: right - 6, x1: right })).top - yOf(askTotal))).toBeLessThan(3)
  await page.screenshot({ path: '.scratchpad/depth-chart.png' })
})

test('depth-chart-bands', async ({ page }) => {
  // 底部读数：±10 bp、±25 bp 里的买量、卖量、买卖比，等于按夹具盘口另算的值。
  const { bids, asks } = await fixtureBook()
  const mid = (bids[0].price + asks[0].price) / 2
  const within = (levels: Level[], bp: number) =>
    levels.reduce(
      (sum, level) => (Math.abs(level.price - mid) * 10_000 <= bp * mid + 1e-6 ? sum + level.amount : sum),
      0,
    )
  await openPanel(page, { kind: 'depthChart', height: 360, time: AT })
  await ready(page)
  for (const bp of [10, 25]) {
    const buy = within(bids, bp)
    const sell = within(asks, bp)
    expect(buy).toBeGreaterThan(0)
    expect(sell).toBeGreaterThan(0)
    await expect(bandText(page, bp, 'bid')).toHaveText(formatQuantity(buy, 'base'))
    await expect(bandText(page, bp, 'ask')).toHaveText(formatQuantity(sell, 'base'))
    await expect(bandText(page, bp, 'ratio')).toHaveText(`${(buy / sell).toFixed(2)}×`)
  }
  await expect(page.locator('.kc-depth-mid')).toContainText(mid.toFixed(1))
})

test('depth-chart-hover', async ({ page }) => {
  // 指着左半边：一条竖线跟着指针，读数写价格、距中间价多少 bp（负）、买盘累计到这个价的量。
  const { bids, asks } = await fixtureBook()
  const mid = (bids[0].price + asks[0].price) / 2
  const near = LEVELS - 1
  const reach = Math.min(mid - bids[near].price, asks[near].price - mid)
  await openPanel(page, { kind: 'depthChart', height: 360, time: AT })
  await ready(page)
  const plot = (await page.locator('.kc-depth-plot').boundingBox())!
  const canvas = (await page.locator('.kc-depth-canvas').boundingBox())!
  const right = canvas.width - AXIS_WIDTH
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.panelHarness.settle())
  const before = await paneShot(page, '.kc-depth-canvas')
  const x = right * 0.25
  await page.mouse.move(plot.x + x, plot.y + plot.height / 2)
  await expect(page.locator('.kc-depth-hover')).toBeVisible()
  // 价格随指针；前后各让两个像素的余地（画布宽按设备像素取整）。
  const priceAt = (px: number) => mid - reach + (px / right) * 2 * reach
  const cumAt = (price: number) => bids.reduce((sum, level) => (level.price >= price ? sum + level.amount : sum), 0)
  const bpAt = (px: number) => ((mid - priceAt(px)) / mid) * 10_000
  const text = (await page.locator('.kc-depth-hover').innerText()).replace(/\s+/g, ' ')
  const bp = Number(/−([\d.]+) bp/.exec(text)?.[1])
  expect(bp).toBeGreaterThanOrEqual(bpAt(x + 2) - 0.05)
  expect(bp).toBeLessThanOrEqual(bpAt(x - 2) + 0.05)
  // 显示的累计量是指针前后两像素之间某个价位的买盘累计，不是别的数。
  const low = cumAt(priceAt(x + 2))
  const high = cumAt(priceAt(x - 2))
  let running = 0
  const allowed = new Set(
    bids
      .map((level) => (running += level.amount))
      .filter((value) => value >= low && value <= high)
      .map((value) => formatQuantity(value, 'base')),
  )
  expect(low).toBeGreaterThan(bids[0].amount)
  const shown = (await page.locator('.kc-depth-hover .is-bid').innerText()).replace('买盘累计', '').trim()
  expect(allowed).toContain(shown)
  // 图上多出一条贯穿图高的竖线，在指针那一列上。
  await expect
    .poll(async () => {
      const change = await paneChange(page, before, '.kc-depth-canvas')
      return (
        change.hits > 100 &&
        change.y1 - change.y0 > plot.height * 0.5 &&
        change.x1 - change.x0 < 20 &&
        Math.abs((change.x0 + change.x1) / 2 - x) < 12
      )
    })
    .toBe(true)
  // 移开指针，读数回到中间价。
  await page.mouse.move(0, 0)
  await expect(page.locator('.kc-depth-mid')).toBeVisible()
})

test('depth-chart-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'depthChart', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
  // 没连接：没有画布，不画任何样本曲线。
  await expect(page.locator('.kc-depth-canvas')).toHaveCount(0)
})

test('depth-chart-no-symbol', async ({ page }) => {
  await openPanel(page, { kind: 'depthChart', symbol: null, time: AT })
  await expect(page.getByText('选择一个品种看它的累计挂单量')).toBeVisible()
  await expect(page.locator('.kc-depth-canvas')).toHaveCount(0)
})

test('depth-chart-link-lost', async ({ page }) => {
  // 链路断了：旧盘口不再画（买、卖色的线都没了），读数清空，面板写「已断开」。
  const service = await startService()
  try {
    const lane = await service.lane(AT)
    const sockets: WebSocketRoute[] = []
    let blocked = false
    await page.routeWebSocket(/\/ws$/, (route) => {
      if (blocked) return void route.close({ code: 1013 })
      route.connectToServer()
      sockets.push(route)
    })
    await openViaService(page, () => lane.endpoint, { kind: 'depthChart', height: 360 })
    await ready(page)
    const canvas = (await page.locator('.kc-depth-canvas').boundingBox())!
    const bid = await token(page, '--bid')
    const ask = await token(page, '--ask')
    const box = { x0: 0, x1: canvas.width - AXIS_WIDTH }
    await expect.poll(async () => (await colorHits(page, bid, box)).hits).toBeGreaterThan(150)
    await expect.poll(async () => (await colorHits(page, ask, box)).hits).toBeGreaterThan(150)

    blocked = true
    await sockets[0].close({ code: 1006 })
    await expect(page.locator('#pane .kc-panel-state')).toContainText('已断开', { timeout: 10_000 })
    await expect.poll(async () => (await colorHits(page, bid, box)).hits).toBe(0)
    await expect.poll(async () => (await colorHits(page, ask, box)).hits).toBe(0)
    await expect(page.locator('.kc-depth-band')).toHaveCount(0)
  } finally {
    await service.stop('SIGKILL')
  }
})
