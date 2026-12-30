// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../packages/service/src/dev/fake-engine'
import type { TradeRow } from '../packages/service/src/warehouse/trade-frames.ts'
import { openWarehouse } from '../packages/service/src/warehouse/warehouse.ts'
import { chart } from './journeys/app'
import { addPanelInDepthCell, openDefaultPerp, expect, openApp, runCommand, test as base } from './journeys/okx'

// 运行中心「成交与成本」整个应用里走一遍（#1992）：引擎策略的成交没有到达价，
// 页面向本机服务问「成交前最近一笔成交价」（服务存的逐笔成交），算出滑点与手续费；点一笔成交，图真的挪到那一刻。
// 引擎是测试进程里的假桥，逐笔成交是启动服务前写进数据目录的，没有一处是页面里写死的数。

const SYMBOL = 'BTC-USDT-SWAP.OKX'
const ARCHIVED = 'BTCUSDT-PERP.OKX'
const T0 = Math.floor((Date.now() - 20 * 60_000) / 1000) * 1000
// 三张单、八笔成交：买六笔卖两笔，成交价比前一笔成交价高（买）或低（卖）。
const FILLS = [
  { order: 'C1', side: 'BUY', at: T0, px: '60003' },
  { order: 'C1', side: 'BUY', at: T0 + 400, px: '60003' },
  { order: 'C1', side: 'BUY', at: T0 + 800, px: '60003' },
  { order: 'C2', side: 'SELL', at: T0 + 60_000, px: '59997' },
  { order: 'C2', side: 'SELL', at: T0 + 60_400, px: '59997' },
  { order: 'C3', side: 'BUY', at: T0 + 120_000, px: '60006' },
  { order: 'C3', side: 'BUY', at: T0 + 120_400, px: '60006' },
  { order: 'C3', side: 'BUY', at: T0 + 120_800, px: '60006' },
]

const push = (engine: FakeEngine) => {
  const now = Date.now()
  const instances = [
    {
      id: 'mid-btc',
      catalog_id: 'trend_donchian',
      catalog_version: '1.0.0',
      account: 'OKX-001',
      symbols: [SYMBOL],
      params: { risk: '30', entry_period: 20, atr_period: 20 },
      state: 'running',
      own_limits: { max_notional: null, max_position_notional: null },
      fills_today: FILLS.length,
      pnl_today: '12.5',
    },
  ]
  engine.instances = instances as never
  engine.push(
    bridgeFrame({
      engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: now },
      instances,
      strategies: [],
      orders: ['C1', 'C2', 'C3'].map((id) => {
        const rows = FILLS.filter((fill) => fill.order === id)
        return {
          client_order_id: id,
          venue_order_id: `V-${id}`,
          strategy_id: 'mid-btc',
          instrument_id: SYMBOL,
          order_side: rows[0].side,
          order_type: 'MARKET',
          order_status: 'FILLED',
          quantity: '0.02',
          filled_qty: '0.02',
          price: null,
          trigger_price: null,
          avg_px: rows[0].px,
          reduce_only: false,
          plan_id: null,
          role: null,
          ts_last: rows[1].at,
        }
      }),
      fills: FILLS.map((fill, index) => ({
        trade_id: `T-${index}`,
        client_order_id: fill.order,
        venue_order_id: `V-${fill.order}`,
        strategy_id: 'mid-btc',
        instrument_id: SYMBOL,
        order_side: fill.side,
        last_qty: '0.01',
        last_px: fill.px,
        commission: '0.3',
        commission_currency: 'USDT',
        ts_event: fill.at,
      })),
      instruments: [{ instrument_id: SYMBOL, multiplier: '1', price_increment: '0.1', size_increment: '0.001' }],
      positions: [],
    }),
  )
}

const test = base.extend<{ engine: FakeEngine }>({
  engine: async ({ page: _page }, use) => {
    const engine = await startFakeEngine()
    push(engine)
    const beat = setInterval(() => push(engine), 500)
    await use(engine)
    clearInterval(beat)
    await engine.close()
  },
  engineUrl: async ({ engine }, use) => use(engine.url),
})
test.use({ recordTrades: true })

const shot = (page: Page, name: string) =>
  process.env.SHOTS
    ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' })
    : Promise.resolve()

test(
  'run-center-cost-app：引擎策略没有到达价，用服务存的成交价算出滑点，点一笔成交图跳到那一刻',
  { tag: '@feature:算法执行分析' },
  async ({ page, rig }) => {
    test.setTimeout(180_000)
    // 每笔成交前 1 秒内服务存着成交价 60000（同一单每笔成交前 0.2 秒内另有一笔，取最近的）；第二张单（卖）故意缺：它前面 5 秒内没有存。
    const rows: TradeRow[] = []
    let id = 9_000_000
    for (const fill of FILLS) {
      if (fill.order === 'C2') continue
      rows.push({ id: id++, count: 1, time: fill.at - 1000, price: 60_000 * 1e9, size: 100, side: 'buy' })
    }
    rows.sort((a, b) => a.time - b.time)
    await rig.restart(async () => {
      const warehouse = await openWarehouse({ dir: join(rig.dataDir, 'warehouse') })
      await warehouse.trades.append({ instrument: ARCHIVED, source: 'okx', decimals: 4, rows })
      await warehouse.close()
    })

    await page.setViewportSize({ width: 1600, height: 900 })
    await openApp(page)
    await openDefaultPerp(page)
    // 运行中心和图表同在联动组 A；原来的图表跟运行中心叠在一格里不在前台，另开一张放在别的格子里看得见。
    await addPanelInDepthCell(page, '图表')

    await runCommand(page, '运行中心')
    const center = page.getByRole('region', { name: /^运行中心/ })
    await expect(center).toContainText('策略运行', { timeout: 60_000 })
    await center.locator('[data-instance="mid-btc"]').click()
    await center.getByRole('tab', { name: '成交与成本' }).click()

    await test.step('引擎的成交没有到达价，页面照样算出数', async () => {
      const pane = center.locator('.kc-cost')
      await expect(pane.getByText('成交前最近的市价（事后查的）').first()).toBeVisible({ timeout: 30_000 })
      await expect(pane.getByText('按成交时刻，只反映盘口跨价，不含等待成本')).toBeVisible()
      // 八笔里六笔（C1、C3）能算；C2 前面 5 秒内没存成交，单独写出来，不猜。
      await expect(pane.getByText(/6\/8 笔能算/)).toBeVisible()
      await expect(pane.getByText(/当时的成交没存到 2/)).toBeVisible()
      await shot(page, 'app-1-overview')
    })

    await test.step('点进一批、一单、一笔成交，图跳到那一刻', async () => {
      const pane = center.locator('.kc-cost')
      await expect(chart(page).getByText(/之间没有柱/)).toHaveCount(0)
      await pane.getByRole('group', { name: '同类订单成本' }).getByRole('button').first().click()
      await pane.getByRole('group', { name: '这一批的订单' }).getByRole('button').first().click()
      await expect(pane.getByText(/基准价 60000/)).toBeVisible()
      await expect(pane.getByText(/这笔成交价比成交早 200 毫秒/)).toBeVisible()
      await shot(page, 'app-2-order')
      await pane
        .getByRole('button', { name: /^在图上看这一刻/ })
        .first()
        .click()
      // 假 OKX 的 K 线是固定的旧历史，成交那一刻图上没有柱：图摆到那一刻，并说「这一段之间没有柱」。
      await expect(chart(page).getByText(/之间没有柱/)).toBeVisible({ timeout: 30_000 })
      await shot(page, 'app-3-chart')
    })

    await test.step('运行中心占满窗口时的样子（截图用）', async () => {
      const tab = page.getByRole('tab', { name: /^运行中心/ }).first()
      const at = (await tab.boundingBox())!
      await page.mouse.dblclick(at.x + at.width + 60, at.y + at.height / 2)
      const pane = center.locator('.kc-cost')
      await expect.poll(() => center.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(1500)
      await pane.getByRole('button', { name: /^返回/ }).first().click()
      await pane.getByRole('button', { name: /^返回/ }).first().click()
      await pane.scrollIntoViewIfNeeded()
      await shot(page, 'app-4-wide')
    })

    await test.step('执行分析与原工作台共用实例，场所、品种、订单与策略盈亏互通', async () => {
      await center.getByRole('button', { name: '执行分析', exact: true }).click()
      const analysis = center.locator('.kc-analytics')
      await expect(analysis.locator('.k-stat')).toHaveCount(6)
      await expect(analysis.locator('.k-sunburst-plot svg')).toBeVisible()
      const legend = analysis.locator('.k-sunburst-list')
      await legend.getByRole('button', { name: 'OKX', exact: true }).click()
      await legend.getByRole('button', { name: ARCHIVED, exact: true }).click()
      await expect(analysis.getByRole('button', { name: /全部场所/ })).toContainText(ARCHIVED)
      await expect(analysis.locator('.kc-venue-bars')).toContainText('OKX')
      await expect(analysis.getByText('缺提交或确认时间')).toBeVisible()
      await shot(page, 'app-5-execution')
      await analysis.getByRole('button', { name: '订单追踪', exact: true }).click()
      await analysis.getByRole('button', { name: 'C2', exact: true }).click()
      await expect(analysis.locator('.kc-exec-detail')).toContainText('C2')
      await analysis.getByRole('button', { name: '策略盈亏' }).click()
      await expect(analysis.locator('.kc-exec-contributions')).toContainText('12.50')
      await analysis.getByText('mid-btc', { exact: true }).click()
      await expect(analysis.locator('.k-sunburst-plot')).toBeVisible()
      await center.getByRole('button', { name: '返回监控' }).click()
      await expect(center.getByRole('tab', { name: '成交与成本' })).toHaveAttribute('aria-selected', 'true')
    })
  },
)
