// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, scan, steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 图上的成交标记（#578，照 TradingView 的 Trading → Executions / Execution labels：买蓝向上的箭头、卖红向下的箭头，箭头在 K 线外侧，旁边写作用与数量，一笔交易的进出场用虚线连起来）：
// 工作区图表画台账里这个品种全部账户的成交（不只是回放账户的），图表设置 › 交易里有「成交标记」「成交标签」两个开关（默认开）。
// 断言用户看到的：画布上成交那一根柱旁有买蓝色的箭头像素，关掉开关后没有；画出来的字是「开多 1」「平多 1」；箭头不落在 K 线实体里；进出场之间有虚线，赚了涨色、亏了跌色。

const BUY_BLUE = near('#3c86d8', true)

type Spot = {
  x: number
  y: number
  price: number
  time: number
  /** 这根柱的最低价、实体上下沿的 y（CSS 像素）。 */
  lowY: number
  bodyTop: number
  bodyBottom: number
  /** 卖出那根柱的 x、卖出价的 y，赚没赚，涨跌色。 */
  exitX: number
  exitY: number
  profit: boolean
  up: string
  down: string
}

/** 开一张 1 分钟图，往台账（手工账户，不是回放账户）补一买一卖，返回买入那根柱在图上的位置。 */
async function openWithFills(page: Page) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings: { timeframe: 'M1', navButtons: 'hidden' },
    width: 760,
    height: 420,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 40, undefined, {
    timeout: 20_000,
  })
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  await page.evaluate(async () => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const buy = bars[bars.length - 30]
    const sell = bars[bars.length - 12]
    const act = window.panelHarness.ledgerAction
    const account = (await act({ type: 'account.create', name: '手工', currency: 'USDT' })) as { id: string }
    await act({
      type: 'instrument.upsert',
      spec: {
        ref: 'SIM1USDT-PERP.SIM',
        kind: 'linear',
        base: 'SIM1',
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      },
    } as never)
    await act({
      type: 'trade.add',
      account: account.id,
      trades: [
        {
          instrument: 'SIM1USDT-PERP.SIM',
          side: 'buy',
          qty: '1',
          price: String(buy.close),
          time: buy.time + 5_000,
          fees: [],
        },
        {
          instrument: 'SIM1USDT-PERP.SIM',
          side: 'sell',
          qty: '1',
          price: String(sell.close),
          time: sell.time + 5_000,
          fees: [],
        },
      ],
    } as never)
  })
  await steady(page)
}

/** 买入那一笔在画布上的位置（CSS 像素，相对画布左上角）：所在那根柱的中心 x、成交价的 y、最低价与实体的 y，以及卖出那一笔的位置。 */
const buySpot = (page: Page): Promise<Spot> =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const [first, second] = window.panelHarness.ledger.queryAll({ kind: 'trades' }) as {
      time: number
      price: string
    }[]
    const bars = chart.mainSeries().bars()
    const barOf = (time: number) => [...bars].reverse().find((item) => item.time <= time)!
    const bar = barOf(first.time)
    const out = barOf(second.time)
    const colors = chart.options().colors
    return {
      x: chart.timeToCoordinate(bar.time)!,
      y: chart.priceToCoordinate(Number(first.price))!,
      price: Number(first.price),
      time: bar.time,
      lowY: chart.priceToCoordinate(bar.low)!,
      bodyTop: chart.priceToCoordinate(Math.max(bar.open, bar.close))!,
      bodyBottom: chart.priceToCoordinate(Math.min(bar.open, bar.close))!,
      exitX: chart.timeToCoordinate(out.time)!,
      exitY: chart.priceToCoordinate(Number(second.price))!,
      profit: Number(second.price) >= Number(first.price),
      up: colors.up,
      down: colors.down,
    }
  })

/** 买入箭头尖在最低价下方 4px、身子再往下 11px：在这一块里数买色的像素。 */
const arrowPixels = async (page: Page, spot: Spot) => {
  const box = { x0: spot.x - 9, x1: spot.x + 9, y0: spot.lowY, y1: spot.lowY + 22 }
  const [main, over] = await Promise.all([scan(page, 0, box, BUY_BLUE), scan(page, 1, box, BUY_BLUE)])
  return main.hits + over.hits
}
const bluePixels = async (page: Page) =>
  (await scan(page, 0, null, BUY_BLUE)).hits + (await scan(page, 1, null, BUY_BLUE)).hits

test('chart-fill-markers: 台账里非回放账户的成交也在主图上画买蓝向上的箭头', async ({ page }) => {
  await openWithFills(page)
  const spot = await buySpot(page)
  // 买入的箭头在这根柱最低价下方，蓝色（不是涨色绿）
  await expect.poll(() => arrowPixels(page, spot)).toBeGreaterThan(10)
  // 不压在 K 线上：实体范围内（x 取箭头那么宽）没有一个买色像素
  const body = { x0: spot.x - 9, x1: spot.x + 9, y0: spot.bodyTop, y1: spot.bodyBottom }
  expect((await scan(page, 0, body, BUY_BLUE)).hits + (await scan(page, 1, body, BUY_BLUE)).hits).toBe(0)
})

test('chart-fill-markers: 一笔交易的进场和出场之间有虚线，赚了涨色、亏了跌色；摘掉连线后虚线像素没了', async ({
  page,
}) => {
  await openWithFills(page)
  const spot = await buySpot(page)
  const color = spot.profit ? spot.up : spot.down
  const hex = color.startsWith('#') && color.length === 7 ? color : null
  expect(hex, `涨跌色 ${color} 要是 #rrggbb`).not.toBeNull()
  const box = {
    x0: spot.x,
    x1: spot.exitX,
    y0: Math.min(spot.y, spot.exitY),
    y1: Math.max(spot.y, spot.exitY),
  }
  const count = async () => (await scan(page, 0, box, near(hex!, true))).hits
  await expect.poll(count).toBeGreaterThan(0)
  const withLink = await count()
  await page.evaluate(() => window.panelHarness.chart()!.setTradeLinks([]))
  await steady(page)
  // 虚线本身占的像素：摘掉后这个颜色的像素明显变少
  expect(withLink - (await count())).toBeGreaterThan(15)
})

test('chart-fill-markers: 标签写作用与数量（开多 1、平多 1，数量照品种的小数位），价不写在标签里', async ({ page }) => {
  await openWithFills(page)
  await page.evaluate(() => {
    const drawn: string[] = []
    Object.assign(window, { drawnText: drawn })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push(String(text))
      return original.call(this, text, ...rest)
    }
  })
  await page.evaluate(() => window.panelHarness.chart()!.resetView())
  await steady(page)
  const drawn = () => page.evaluate(() => (window as unknown as { drawnText: string[] }).drawnText)
  const has = async (pattern: RegExp) => (await drawn()).some((text) => pattern.test(text))
  await expect.poll(() => has(/^开多 1(\.0+)?$/)).toBe(true)
  await expect.poll(() => has(/^平多 1(\.0+)?$/)).toBe(true)
  expect((await drawn()).some((text) => text.includes('@'))).toBe(false)
})

test('chart-fill-markers: 设置 › 交易 › 成交标记关掉后没有箭头，打开又回来', async ({ page }) => {
  await openWithFills(page)
  const spot = await buySpot(page)
  await expect.poll(() => arrowPixels(page, spot)).toBeGreaterThan(10)
  await page.evaluate(() => window.panelHarness.settings({ showExecutions: false }))
  await steady(page)
  await expect.poll(() => bluePixels(page)).toBe(0)
  await page.evaluate(() => window.panelHarness.settings({ showExecutions: true }))
  await steady(page)
  await expect.poll(() => arrowPixels(page, spot)).toBeGreaterThan(10)
})

test('chart-fill-markers: 成交标签关掉后箭头还在、旁边的字没了', async ({ page }) => {
  await openWithFills(page)
  await page.evaluate(() => {
    const drawn: string[] = []
    Object.assign(window, { drawnText: drawn })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push(String(text))
      return original.call(this, text, ...rest)
    }
  })
  const labels = () =>
    page.evaluate(() =>
      (window as unknown as { drawnText: string[] }).drawnText.filter((text) => /^(开|加|平)(多|空) 1/.test(text)),
    )
  // 标签开着：买、卖各一个
  await page.evaluate(() => window.panelHarness.settings({ showExecutionLabels: false }))
  await page.evaluate(() => window.panelHarness.settings({ showExecutionLabels: true }))
  await expect.poll(async () => (await labels()).length).toBeGreaterThanOrEqual(2)
  // 关掉：清空记录后再重画，画不出标签，箭头还在
  await page.evaluate(() => window.panelHarness.settings({ showExecutionLabels: false }))
  await steady(page)
  await page.evaluate(() => ((window as unknown as { drawnText: string[] }).drawnText.length = 0))
  await page.evaluate(() => window.panelHarness.chart()!.resetView())
  await steady(page)
  expect(await labels()).toEqual([])
  expect(await bluePixels(page)).toBeGreaterThan(10)
})
