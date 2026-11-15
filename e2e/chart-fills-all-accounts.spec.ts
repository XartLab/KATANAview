// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, scan, steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 图上的成交不只回放账户（#716）：不在回放交易里时，台账里这个品种上各账户（手工补录、CSV 导入……）的成交都画成交箭头。
// 模拟盘这类适配器账户挂着的委托画成只读委托线（不能拖、没有 ✕）。图表设置 › 交易的「成交标记」关掉全部箭头，「成交与委托账户」只看一个账户。
// 挂单只由适配器写进台账（手工补录不许记挂单），这里经台账给适配器的写入口（claimAdapter）写一个模拟盘账户和它的挂单，跟 OKX 模拟盘同步进来的一样。
// 断言用户看到的：各账户买入那根柱的最低价下方有买蓝色箭头的像素、挂单价那一行有委托线的像素；关掉开关、换账户后对应的像素没了；委托线点不中。

const BUY_BLUE = near('#3c86d8', true)

type Spot = { x: number; lowY: number }

/** 开一张 1 分钟图：「导入」账户在倒数第 30 根买、第 12 根卖，「手工」账户在倒数第 24 根买、第 6 根卖（都平了，不留持仓线）。 */
async function openWithAccounts(page: Page) {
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
  const seeded = await page.evaluate(async () => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const act = window.panelHarness.ledgerAction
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
    const seed = async (name: string, source: 'import' | 'manual', buyAt: number, sellAt: number) => {
      const made = (await act({ type: 'account.create', name, source, currency: 'USDT' })) as { id: string }
      const buy = bars[bars.length - buyAt]
      const sell = bars[bars.length - sellAt]
      const fill = (side: string, bar: typeof buy) => ({
        instrument: 'SIM1USDT-PERP.SIM',
        side,
        qty: '1',
        price: String(bar.close),
        time: bar.time + 5_000,
        fees: [],
      })
      await act({ type: 'trade.add', account: made.id, trades: [fill('buy', buy), fill('sell', sell)] } as never)
      return { id: made.id, time: buy.time, low: buy.low }
    }
    // 模拟盘账户：只有适配器建得了、写得了挂单；挂单价放在最近 40 根的最高价与最低价中间
    const write = window.panelHarness.ledger.claimAdapter('e2e-demo')
    const adapter = (action: unknown) => write(action as never) as { ok: boolean; id?: string; message?: string }
    const demo = adapter({ type: 'account.create', name: 'OKX 模拟盘', source: 'sim', currency: 'USDT' })
    if (!demo.ok) throw new Error(demo.message)
    const visible = bars.slice(-40)
    const orderPrice = Number(
      ((Math.max(...visible.map((bar) => bar.high)) + Math.min(...visible.map((bar) => bar.low))) / 2).toFixed(1),
    )
    const placed = adapter({
      type: 'order.add',
      account: demo.id,
      orders: [
        {
          instrument: 'SIM1USDT-PERP.SIM',
          side: 'buy',
          type: 'limit',
          qty: '2',
          price: String(orderPrice),
          state: 'working',
          createdAt: bars[bars.length - 3].time,
        },
      ],
    })
    if (!placed.ok) throw new Error(placed.message)
    return {
      imported: await seed('导入', 'import', 30, 12),
      manual: await seed('手工', 'manual', 24, 6),
      demo: demo.id!,
      orderPrice,
    }
  })
  await steady(page)
  return seeded
}

/** 买入那根柱在画布上的位置（CSS 像素）：画完再量，图在补录之后可能挪过。 */
const spotOf = (page: Page, bar: { time: number; low: number }): Promise<Spot> =>
  page.evaluate(({ time, low }) => {
    const chart = window.panelHarness.chart()!
    return { x: chart.timeToCoordinate(time)!, lowY: chart.priceToCoordinate(low)! }
  }, bar)

/** 挂单价那一行（上下各 1px）里买入色（涨色）的像素：委托线是横贯绘图区的虚线。 */
const orderLinePixels = async (page: Page, price: number) => {
  const { y, up } = await page.evaluate((value) => {
    const chart = window.panelHarness.chart()!
    return { y: chart.priceToCoordinate(value)!, up: chart.options().colors.up }
  }, price)
  const box = { x0: 0, x1: 640, y0: y - 1, y1: y + 1 }
  return (await scan(page, 0, box, near(up, true))).hits + (await scan(page, 1, box, near(up, true))).hits
}

/** 买入箭头在最低价下方：这一块里买蓝色的像素。 */
const arrowPixels = async (page: Page, spot: Spot) => {
  const box = { x0: spot.x - 9, x1: spot.x + 9, y0: spot.lowY, y1: spot.lowY + 22 }
  return (await scan(page, 0, box, BUY_BLUE)).hits + (await scan(page, 1, box, BUY_BLUE)).hits
}

test('chart-fills-all-accounts: 导入、手工两个账户的成交各在自己那根柱上画箭头；关掉「成交标记」都没了', async ({
  page,
}) => {
  const seeded = await openWithAccounts(page)
  const imported = await spotOf(page, seeded.imported)
  const manual = await spotOf(page, seeded.manual)
  await expect.poll(() => arrowPixels(page, imported)).toBeGreaterThan(10)
  await expect.poll(() => arrowPixels(page, manual)).toBeGreaterThan(10)

  await page.evaluate(() => window.panelHarness.settings({ showExecutions: false }))
  await steady(page)
  await expect.poll(() => arrowPixels(page, imported)).toBe(0)
  await expect.poll(() => arrowPixels(page, manual)).toBe(0)

  await page.evaluate(() => window.panelHarness.settings({ showExecutions: true }))
  await steady(page)
  await expect.poll(() => arrowPixels(page, imported)).toBeGreaterThan(10)
})

test('chart-fills-all-accounts: 「成交与委托账户」只看手工账户时导入账户的箭头没了，换回全部账户又回来', async ({
  page,
}) => {
  const seeded = await openWithAccounts(page)
  const imported = await spotOf(page, seeded.imported)
  const manual = await spotOf(page, seeded.manual)
  await expect.poll(() => arrowPixels(page, imported)).toBeGreaterThan(10)

  await page.evaluate((id) => window.panelHarness.settings({ tradesAccount: id }), seeded.manual.id)
  await steady(page)
  await expect.poll(() => arrowPixels(page, imported)).toBe(0)
  expect(await arrowPixels(page, manual)).toBeGreaterThan(10)

  await page.evaluate(() => window.panelHarness.settings({ tradesAccount: 'all' }))
  await steady(page)
  await expect.poll(() => arrowPixels(page, imported)).toBeGreaterThan(10)
})

test('chart-fills-all-accounts: 模拟盘账户的挂单画只读委托线：标签写方向单型数量，整行点不中（不能拖、没有 ✕）；只看手工账户时没了', async ({
  page,
}) => {
  const seeded = await openWithAccounts(page)
  const lines = page.getByRole('list', { name: '图上的交易线' })
  await expect(lines).toContainText('买 限价 2')
  await expect.poll(() => orderLinePixels(page, seeded.orderPrice)).toBeGreaterThan(60)
  const withLine = await orderLinePixels(page, seeded.orderPrice)
  const hits = await page.evaluate((price) => {
    const chart = window.panelHarness.chart()!
    const y = chart.priceToCoordinate(price)!
    const seen = new Set<string>()
    for (let x = 0; x < chart.element.clientWidth; x += 1)
      for (const dy of [-2, 0, 2]) seen.add(String(chart.hitAt(x, y + dy)))
    return [...seen].filter((id) => id.startsWith('trade:'))
  }, seeded.orderPrice)
  expect(hits).toEqual([])

  await page.evaluate((id) => window.panelHarness.settings({ tradesAccount: id }), seeded.manual.id)
  await steady(page)
  await expect(lines).toHaveCount(0)
  // 虚线本身占的像素：只看手工账户后这一行的涨色像素明显变少（剩下的是穿过这一价的 K 线）
  expect(withLine - (await orderLinePixels(page, seeded.orderPrice))).toBeGreaterThan(60)
})
