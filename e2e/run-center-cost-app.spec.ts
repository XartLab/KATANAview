// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import type { ChartApi } from '@katanaview/chart'
import { writeFile } from 'node:fs/promises'
import { simTrades } from '../packages/market/src/sim/trades'
import { simDepth } from '../packages/market/src/sim/depth'
import { simInstrumentByRef } from '../packages/market/src/sim/sim-market'
import { verifySettlement } from './journeys/transfer-settlement'
import { compareSimFills } from './journeys/sim-audit'
import { openConnections, closeConnections, openPaperForm } from './journeys/agent-kit'
import { strategyMarkets } from './journeys/strategy-markets'
import {
  checkAllocation,
  checkCurrency,
  checkDrawdown,
  checkWindows,
  seedPerformance,
} from './journeys/portfolio-performance'
import {
  amendRebalance,
  capacityTurns,
  frozenNav,
  reconcileGateway,
  roundedTracking,
} from './journeys/portfolio-validation'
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

const test = base.extend<{
  engine: FakeEngine
  market: ReturnType<typeof strategyMarkets> | null
}>({
  market: async ({ multiMarket }, use) => use(multiMarket ? strategyMarkets(Date.now()) : null),
  engine: async ({ page: _page, market }, use) => {
    const engine = await startFakeEngine()
    if (market) {
      const time = Date.now() - 3000
      engine.interventions.push(
        {
          action: 'params_change',
          instance: 'trend-sim',
          outcome: 'requested',
          recorded_at: time,
          source: 'panel',
          reason: '核对执行偏差',
        },
        {
          action: 'params_change',
          instance: 'trend-sim',
          outcome: 'failed',
          recorded_at: time + 1000,
          source: 'panel',
          reason: '参数未生效',
        },
        {
          action: 'params_change',
          instance: 'cn-core',
          outcome: 'succeeded',
          recorded_at: time,
          source: 'panel',
          reason: '隔离实例操作',
        },
      )
    }
    const publish = market?.push ?? push
    publish(engine)
    const beat = setInterval(() => publish(engine), 500)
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
  { tag: ['@feature:算法执行分析', '@feature:按品种下钻成交成本'] },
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
      const dims = pane.getByRole('group', { name: '分组方式' })
      await dims.getByRole('button', { name: '品种', exact: true }).click()
      await dims.getByRole('button', { name: '执行方式', exact: true }).click()
      const group = pane.getByRole('group', { name: '同类订单成本' })
      await expect(group).toContainText(ARCHIVED)
      await expect(group).toContainText('未报算法')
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

test.describe('多场所共用一套工作台', () => {
  test.use({ multiMarket: true })

  const connectMarkets = async (dataDir: string) => {
    const connections = ['okx', 'binance', 'sim'].map((provider) => ({
      id: provider === 'sim' ? 'sim' : provider + '-public',
      provider,
      name: provider,
      autoConnect: true,
      env: 'live',
      fields: {},
      on: true,
      manual: false,
    }))
    await writeFile(join(dataDir, 'connections.json'), JSON.stringify({ connections }))
  }

  test('组合收益、收盘重建与原币折算', { tag: ['@feature:账户收益分期'] }, async ({ page, rig }) => {
    test.setTimeout(90_000)
    let report!: Awaited<ReturnType<typeof seedPerformance>>
    await rig.restart(async () => {
      await connectMarkets(rig.dataDir)
      report = await seedPerformance(rig.dataDir)
    })
    await page.setViewportSize({ width: 1600, height: 1000 })
    await openApp(page)
    await runCommand(page, '运行中心')
    const center = page.getByRole('region', { name: /^运行中心/ })
    await page
      .getByRole('tab', { name: /^运行中心/ })
      .first()
      .dblclick()
    await center.locator('[data-instance="cn-core"]').click()
    await center.getByRole('button', { name: '组合资产', exact: true }).click()
    const analysis = center.locator('.kc-analytics')
    await analysis.getByRole('combobox', { name: '资产账户' }).click()
    await page.getByRole('option', { name: /SIM-RETURNS/ }).click()
    await analysis.getByRole('button', { name: '区间归因', exact: true }).click()
    const cash = analysis.getByRole('region', { name: '区间归因' })
    await test.step('已清仓的成交仍可追溯，入金与账户利息不混入品种收益', async () => {
      const grid = cash.getByRole('table', { name: '持仓与成交分解' })
      const funding = grid.locator('tbody tr').filter({ hasText: '-7,500.00' })
      await expect(funding).toHaveCount(1)
      await expect(grid.getByText('17,000.00').first()).toBeVisible()
      await shot(page, 'ledger-cashflow')
      await funding.getByRole('button').click()
      const linked = cash.getByRole('table', { name: '关联成交' })
      await expect(linked.locator('tbody tr')).toHaveCount(4)
      for (const id of report.ids) await expect(linked).toContainText(id)
      await expect(cash.getByRole('table', { name: '收支明细 · USDT' }).locator('tbody tr')).toHaveCount(7)
      await funding.getByRole('button').click()
    })
    await test.step('L4 P05 两策略贡献、其余收支和未归属差额还原权益变化', () => checkAllocation(cash, report))
    await test.step('L4 R07 日月、指定区间和滚动收益核对开仓与成交', () => checkWindows(cash, report))
    await test.step('L4 R05 同刻实测与收盘重建的最深回撤定位同一笔成交', () => checkDrawdown(cash, report))
    await test.step('L4 R02 已平、浮盈与费用按正向反向和交叉汇率折算', () => checkCurrency(page, analysis, report))
  })

  test(
    '中断时间只计实测并关联中断期间的未完委托',
    { tag: ['@feature:按订阅核对行情可用率'] },
    async ({ page, rig, engine, market }) => {
      const open = market!.orders.find(
        (row) => row.strategy_id === 'trend-sim' && row.instrument_id === SYMBOL && row.order_status === 'ACCEPTED',
      )
      if (!open) throw Error('隔离行情缺少在场委托')
      market!.push(engine)
      await rig.restart(() => connectMarkets(rig.dataDir))
      await page.setViewportSize({ width: 1600, height: 1000 })
      await openApp(page)
      await runCommand(page, '运行中心')
      const center = page.getByRole('region', { name: /^运行中心/ })
      await page
        .getByRole('tab', { name: /^运行中心/ })
        .first()
        .dblclick()
      await center.locator('[data-instance="trend-sim"]').click()
      await center.getByRole('button', { name: '执行分析', exact: true }).click()
      const analysis = center.locator('.kc-analytics')
      await analysis.getByRole('button', { name: '观测记录' }).click()
      await test.step('L4 A08 独立行情真实断连、重订阅和恢复，排除未观测时间并定位中断时的在场委托', async () => {
        const feed = analysis.locator('.kc-observation[data-symbol="' + ARCHIVED + '"]')
        await expect(feed).toHaveAttribute('data-observed-ms', /^[1-9]/, { timeout: 15000 })
        await expect(feed).toHaveAttribute('data-unobserved-ms', /^[1-9]/)
        const active = () =>
          rig.fake.subscriptions.filter(
            (s) => s.op === 'subscribe' && s.channel === 'tickers' && s.instId === 'BTC-USDT-SWAP',
          ).length
        await expect.poll(active).toBeGreaterThan(0)
        const before = active()
        rig.fake.dropSockets('tickers')
        await expect(feed).toHaveAttribute('data-unavailable-ms', /^[1-9]/, { timeout: 12000 })
        await expect.poll(active, { timeout: 15000 }).toBeGreaterThan(before)
        const segment = feed.locator('[data-status="down"]').last()
        // 重订阅时两次明确状态之间允许有未观测空档，只有最后一段恢复在线才算恢复。
        await expect(segment).toBeVisible()
        await expect(feed.locator('.k-uptime-cell').last()).toHaveAttribute('data-status', 'up', { timeout: 10000 })
        await expect(analysis.locator('.kc-observation[data-symbol="BTCUSDT-PERP.BINANCE"]')).toHaveAttribute(
          'data-unavailable-ms',
          '0',
        )
        await segment.press('Enter')
        await expect(segment).toHaveAttribute('aria-pressed', 'true')
        await expect(feed.getByRole('button', { name: 'TR-01', exact: true })).toHaveCount(0)
        await feed.getByRole('button', { name: String(open.client_order_id), exact: true }).click()
        await expect(analysis.locator('tr[data-selected="true"]')).toContainText(String(open.client_order_id))
      })
    },
  )

  test(
    '策略计划从冻结预测到三片实发、迟到重报和母单实际损耗',
    {
      tag: [
        '@feature:母子单进度',
        '@feature:在途母子单执行监控',
        '@feature:在途执行成本追踪',
        '@feature:交易前成本预测',
      ],
    },
    async ({ page, rig, market, engine }) => {
      test.setTimeout(90000)
      const simulation = market!
      const publish = (stage: Parameters<typeof simulation.includeAlgorithm>[0]) => {
        const frame = simulation.includeAlgorithm(stage)
        simulation.push(engine)
        return frame
      }
      const initial = publish('planned')
      const frozen = { ...initial.forecast }
      expect(initial.fills).toHaveLength(0)
      expect(frozen.at).toBeLessThan(initial.orders[0].ts_submitted)
      await rig.restart(() => connectMarkets(rig.dataDir))
      await page.setViewportSize({ width: 1600, height: 1000 })
      await openApp(page)
      await runCommand(page, '运行中心')
      const center = page.getByRole('region', { name: /^运行中心/ })
      await page
        .getByRole('tab', { name: /^运行中心/ })
        .first()
        .dblclick()
      await center.locator('[data-instance="algo-sim"]').click()
      await center.getByRole('button', { name: '执行分析', exact: true }).click()
      const analysis = center.locator('.kc-analytics')
      const button = (name: string) => analysis.getByRole('button', { name, exact: true })
      await button('订单追踪').click()
      const parent = analysis.getByRole('table', { name: '父子单进度' }).getByRole('button', { name: /ALGO-SIM-1$/ })
      await parent.click()
      const audit = analysis.locator('summary').filter({ hasText: '策略分片对账' })
      const plan = (key: string) => analysis.locator('[data-stat="plan-' + key + '"] .k-stat-value')
      const expand = async () => {
        await expect(audit).toBeVisible()
        if (!(await audit.locator('..').evaluate((node) => node.hasAttribute('open')))) await audit.click()
      }
      await expand()
      await expect(plan('target')).toHaveText('6')
      await expect(plan('filled')).toHaveText('0')
      await test.step('L4 T03 暂停、恢复和追踪在途母单', async () => {
        const paused = publish('paused')
        expect(paused.filled).toBe('2')
        await expect(audit).toContainText('主动暂停')
        await expand()
        await expect(analysis.locator('.kc-exec-detail')).toContainText('等待策略改量')
        await shot(page, 'algorithm-paused')
        const active = publish('working')
        await expect(audit).toContainText('v2')
        await expand()
        await expect(plan('filled')).toHaveText('5')
        await expect(plan('left')).toHaveText('3')
        await test.step('L4 A03 在途母单修订限价，分段复算数量、合格均价和滑点', async () => {
          const stamp = active.plan.as_of!
          const submitted = active.orders[0].ts_submitted
          const changed = active.plan.versions[1].effective_at
          const phases = button('按限价分段核查')
          await phases.click()
          const rows = analysis.getByRole('table', { name: '分段执行成本' }).locator('tbody tr')
          await expect(rows).toHaveCount(2)
          const prints = simTrades(simInstrumentByRef(active.instrument)!, {
            start: submitted,
            end: stamp,
            limit: Infinity,
            now: stamp,
          })
          expect(active.orders[1].price).not.toBe(active.orders[2].price)
          for (const [i, child] of active.orders.slice(1).entries()) {
            const allowed = prints.filter(
              (p) => (i === 0 ? p.time < changed : p.time > changed) && p.price <= Number(child.price),
            )
            const volume = allowed.reduce((sum, t) => sum + t.amount, 0)
            expect(volume).toBeGreaterThan(0)
            const vwap = allowed.reduce((sum, t) => sum + t.price * t.amount, 0) / volume
            const cells = rows.nth(i).getByRole('cell')
            await expect(cells.nth(1)).toHaveText(child.price)
            await expect(cells.nth(3)).toHaveText(child.filled_qty)
            expect(Number(await cells.nth(5).innerText())).toBeCloseTo(vwap, 3)
            expect(Number(await cells.nth(6).innerText())).toBeCloseTo(
              (Number(child.avg_px) - vwap) * Number(child.filled_qty),
              3,
            )
          }
          await shot(page, 'algorithm-limits')
          await phases.click()
        })
      })
      const done = publish('completed')
      await test.step('L4 T02 三片改量、重报去重和跨版本迟到成交', async () => {
        expect(done.filled).toBe('8')
        expect(done.duplicates).toBe(1)
        expect(done.late).toBe(1)
        await expect(audit).toContainText('计划完成')
        await expand()
        await expect(plan('target')).toHaveText('8')
        await expect(plan('filled')).toHaveText('8')
        await expect(plan('left')).toHaveText('0')
        await expect(plan('rate')).toHaveText('100.00%')
        const costAtSubmission = done.orders
          .slice(1)
          .reduce((sum, o) => sum + (Number(o.avg_px) - Number(o.submit_mid)) * Number(o.filled_qty), Number(done.fee))
        const metric = analysis.locator('[data-stat="cost"] .k-stat-value')
        await expect
          .poll(async () => Number((await metric.innerText()).replaceAll(',', '')))
          .toBeCloseTo(costAtSubmission, 2)
        const slices = analysis.getByRole('table', { name: '策略分片对账' })
        await expect(slices.locator('tbody tr')).toHaveCount(3)
        for (const [i, qty] of ['2', '3', '3'].entries())
          await expect(slices.locator('tbody tr').nth(i).getByRole('cell').nth(5)).toHaveText(qty)
        const versions = analysis.locator('[aria-label="计划版本"]')
        await versions.getByText('v1', { exact: true }).click()
        await expect(plan('target')).toHaveText('6')
        await expect(plan('filled')).toHaveText(
          String(
            Number(
              done.fills
                .filter((f) => f.plan_version === 1 && f.received_at < done.plan.versions[1].effective_at)
                .reduce((n, f) => n + Number(f.last_qty), 0)
                .toFixed(8),
            ),
          ),
        )
        await versions.getByText('v2', { exact: true }).click()
        await expect(plan('filled')).toHaveText('8')
        const receipts = analysis.locator('summary').filter({ hasText: '原始事件' })
        await expect(receipts).toContainText('重复回报 1')
        await expect(receipts).toContainText('乱序回报 1')
        await receipts.click()
        const raw = analysis.getByRole('table', { name: '分片原始事件' })
        const delayed = done.fills.find((f) => f.received_at - f.ts_event > 1000)!
        await expect(raw.getByRole('row').filter({ hasText: '乱序回报' })).toContainText(delayed.trade_id)
        await shot(page, 'algorithm-slices')
      })
      await test.step('L4 T01 场所受理号、母子单与成交号贯通，缺号回报单列', async () => {
        await analysis.locator('summary').filter({ hasText: '受理与成交追踪' }).click()
        const linked = analysis.getByRole('table', { name: '场所受理与成交' })
        const gaps = analysis.getByRole('table', { name: '待核实回报' }).locator('tbody tr')
        const missing = done.fills.filter((f) => !f.venue_order_id)
        expect(missing).toHaveLength(1)
        await expect(gaps).toHaveCount(1)
        await expect(gaps.getByRole('cell').nth(0)).toHaveText('缺号回报')
        await expect(gaps.getByRole('cell').nth(1)).toHaveText('—')
        await expect(gaps.getByRole('cell').nth(2)).toHaveText(missing[0].client_order_id)
        await expect(gaps.getByRole('cell').nth(3)).toHaveText(missing[0].trade_id)
        await expect(linked.locator('tbody tr')).toHaveCount(done.fills.length - 1)
        await expect(linked.getByText(missing[0].trade_id, { exact: true })).toHaveCount(0)
        const fill = done.fills.find((f) => f.venue_order_id)!
        const child = done.orders.find((o) => o.client_order_id === fill.client_order_id)!
        const row = linked.getByRole('row').filter({ has: page.getByText(fill.trade_id, { exact: true }) })
        await expect(row.getByRole('cell').nth(0)).toHaveText(child.venue_order_id!)
        await expect(row.getByRole('cell').nth(1)).not.toHaveText('—')
        await expect(row.getByRole('cell').nth(2)).toHaveText(done.orders[0].client_order_id)
        await expect(row.getByRole('button', { name: fill.trade_id, exact: true })).toBeVisible()
        await row.getByRole('button', { name: child.client_order_id, exact: true }).click()
        await button('返回母单 ' + done.orders[0].client_order_id).click()
        await expand()
        await expect(plan('filled')).toHaveText('8')
      })
      await test.step('L4 A05 改量前后的冻结预测与实际分项成本逐版核对', async () => {
        await button('预测偏差').click()
        const report = analysis.getByRole('table', { name: '预测与实际执行成本' })
        await expect(report.locator('tbody')).toHaveCount(2)
        await expect(analysis.locator('.kc-exec-detail')).toContainText('成交覆盖率 100.00%')
        const number = (n: string) => Number(n.replaceAll(',', ''))
        let total = 0
        for (const [i, pre] of [frozen, done.orders[2].pre_trade].entries()) {
          const section = report.locator('tbody').nth(i)
          await expect(section).toContainText('版本 ' + pre.version)
          const batch = done.fills.filter((f) => f.plan_version === pre.version)
          const qty = batch.reduce((s, f) => s + Number(f.last_qty), 0)
          const paid = batch.reduce((s, f) => s + Number(f.commission), 0)
          const realized = batch.reduce((s, f) => s + (Number(f.last_px) - Number(pre.mid)) * Number(f.last_qty), paid)
          const expected = (qty * Number(pre.mid) * (pre.fee_bp + pre.spread_bp + pre.wait_bp + pre.impact_bp)) / 10000
          const costs = section.locator('tr').filter({ has: page.locator('td') })
          const amounts = await Promise.all(
            (await costs.all()).map(async (row) => number(await row.getByRole('cell').nth(4).innerText())),
          )
          expect(amounts).toHaveLength(5)
          expect(amounts[0]).toBeCloseTo(paid, 7)
          expect(amounts.slice(0, 4).reduce((a, b) => a + b, 0)).toBeCloseTo(realized, 7)
          const values = (
            await section.getByRole('row').filter({ hasText: '总成本' }).getByRole('cell').allTextContents()
          ).map(number)
          expect(values[3]).toBeCloseTo(expected, 7)
          expect(values[4]).toBeCloseTo(realized, 7)
          expect(values[5]).toBeCloseTo(realized - expected, 7)
          total += realized
        }
        expect(number(await report.locator('tfoot').getByRole('cell').nth(3).innerText())).toBeCloseTo(total, 7)
        const first = await report.innerText()
        expect(publish('completed').forecast).toEqual(frozen)
        await analysis
          .getByRole('table', { name: '父子单进度' })
          .getByRole('button', { name: 'ALGO-SIM-1-3', exact: true })
          .click()
        await expect(report).toHaveText(first, { useInnerText: true })
        await shot(page, 'algorithm-forecast')
      })
    },
  )

  test(
    '两户模拟调拨按在途与到账核对可用余额和交易范围',
    { tag: ['@feature:账户资金与权限', '@feature:账户范围与限额试算'] },
    async ({ page, rig }) => {
      await rig.restart(() => connectMarkets(rig.dataDir))
      await page.setViewportSize({ width: 1600, height: 1000 })
      await openApp(page)
      await runCommand(page, '运行中心')
      const center = page.getByRole('region', { name: /^运行中心/ })
      await page
        .getByRole('tab', { name: /^运行中心/ })
        .first()
        .dblclick()
      await center.locator('[data-instance="cn-core"]').click()
      await center.getByRole('button', { name: '组合资产', exact: true }).click()
      const analysis = center.locator('.kc-analytics')
      await analysis.getByRole('button', { name: '资金与权限', exact: true }).click()
      const funds = analysis.getByRole('region', { name: '资金与权限' })
      await funds.getByRole('button', { name: '模拟限额试算' }).click()
      const notional = funds.getByRole('textbox', { name: '新增名义金额' })
      // 专用空仓模拟账户有独立的原币余额，不借用引擎里对账异常的仓位。
      const dialog = await openConnections(page, '连接')
      for (const [name, available] of [
        ['调拨甲', '30100'],
        ['调拨乙', '41000'],
      ] as const) {
        const form = await openPaperForm(dialog)
        await form.getByRole('textbox', { name: '模拟账户名' }).fill(name)
        await form.getByRole('textbox', { name: '初始资金' }).fill(available)
        await form.getByRole('button', { name: '开户', exact: true }).click()
        await expect(dialog.getByRole('listitem', { name, exact: true })).toBeVisible()
      }
      await closeConnections(page)
      await funds.getByRole('combobox', { name: '试算品种' }).click()
      await page
        .getByRole('option', { name: /605990/ })
        .first()
        .click()
      await notional.fill('41050')
      await funds.getByRole('button', { name: '模拟资金调拨' }).click()
      await funds.getByRole('textbox', { name: '模拟调拨金额' }).fill('100')
      await expect(funds.getByRole('combobox', { name: '调拨原币' })).toBeVisible()
      const selectPhase = async (label: string, option: RegExp) => {
        await funds.getByRole('combobox', { name: label }).click()
        await page.getByRole('option', { name: option }).click()
      }
      await selectPhase('调拨原币', /^CNY$/)
      await selectPhase('转出模拟账户', /调拨甲/)
      await selectPhase('转入模拟账户', /调拨乙/)
      await funds.getByRole('textbox', { name: '模拟调拨金额' }).fill('100')
      const transfers = funds.getByRole('table', { name: '模拟调拨资金变化' })
      await expect(transfers.getByRole('row')).toHaveCount(7)
      const recipient = funds
        .getByRole('table', { name: '模拟账户交易范围' })
        .getByRole('row')
        .filter({ hasText: '调拨乙' })
      await selectPhase('调拨联动阶段', /^在途$/)
      await expect(recipient).toContainText('41000')
      await selectPhase('调拨联动阶段', /^到账$/)
      await expect(recipient).toContainText('41100')
      await shot(page, 'portfolio-funds')
      await verifySettlement(funds, rig)
    },
  )
  test(
    '沪深北成交按人民币计价，持仓从台账读取并可回到各自的策略',
    {
      tag: [
        '@feature:算法执行分析',
        '@feature:母子单进度',
        '@feature:执行参数校准',
        '@feature:场所成交分组',
        '@feature:组合样本外回测',
        '@feature:账户收益分期',
        '@feature:账户资金与权限',
        '@feature:委托受理与处置追踪',
        '@feature:在途母子单执行监控',
        '@feature:历史逐笔与盘口回查',
        '@feature:订单到达价与执行损耗',
        '@feature:按日分组核对执行损耗',
        '@feature:在途执行成本追踪',
        '@feature:委托回报分段耗时',
        '@feature:交易前成本预测',
        '@feature:按订阅核对行情可用率',
        '@feature:子单成交与撤拒分布',
        '@feature:成交后多时点对照',
        '@feature:含费实现价差核对',
        '@feature:按规模核对报价价差',
        '@feature:限价内外成交参与率',
        '@feature:带交易约束的目标权重',
        '@feature:跟踪误差约束与归因',
        '@feature:分账户模拟再平衡',
        '@feature:策略区间收益归因',
        '@feature:持仓因子与剩余风险',
        '@feature:资金规模与策略容量',
        '@feature:预测信号留出检验',
        '@feature:持仓风险与尾部损失贡献',
        '@feature:交易账户回报核对',
        '@feature:跨市场折算核对',
        '@feature:策略限额与回撤试算',
        '@feature:历史收益与回撤定位',
        '@feature:跨账户分层敞口',
        '@feature:分期与滚动收益核对',
        '@feature:同账户多策略持仓归属',
        '@feature:可用资金与交收占用',
        '@feature:账户范围与限额试算',
        '@feature:账户到持仓浮盈核对',
      ],
    },
    async ({ page, rig, market }) => {
      test.setTimeout(150_000)
      await rig.restart(async () => {
        await connectMarkets(rig.dataDir)
        await writeFile(
          join(rig.dataDir, 'trade-archive.json'),
          JSON.stringify({ enabled: true, instruments: [ARCHIVED] }),
        )
        const warehouse = await openWarehouse({ dir: join(rig.dataDir, 'warehouse') })
        try {
          for (const [instrument, rows] of market!.tape)
            await warehouse.trades.append({
              instrument,
              source: instrument.endsWith('.OKX') ? 'okx' : instrument.endsWith('.BINANCE') ? 'binance' : 'sim',
              decimals: 4,
              rows,
            })
        } finally {
          await warehouse.close()
        }
      })
      await page.setViewportSize({ width: 1600, height: 1000 })
      await openApp(page)
      await runCommand(page, '运行中心')
      const center = page.getByRole('region', { name: /^运行中心/ })
      await page
        .getByRole('tab', { name: /^运行中心/ })
        .first()
        .dblclick()
      await center.locator('[data-instance="cn-core"]').click()
      await center.getByRole('button', { name: '执行分析', exact: true }).click()
      const analysis = center.locator('.kc-analytics')
      const button = (name: string) => analysis.getByRole('button', { name, exact: true })
      await expect(analysis).toContainText('25/25', { timeout: 30000 })
      // 模拟价格随交易日变化。独立按引擎逐笔回报的分和股重算成交额，不读取界面或工作台的汇总值。
      const records = market!.fills.filter((f) => f.strategy_id === 'cn-core')
      expect(records).toHaveLength(25)
      const cents = (suffix = '') =>
        records
          .filter((f) => String(f.instrument_id).endsWith(suffix))
          .reduce((sum, f) => sum + Math.round(Number(f.last_px) * 100) * Number(f.last_qty), 0)
      const cash = (n: number) =>
        (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      const shenzhen = cash(cents('.XSHE'))

      const stat = (id: string) => analysis.locator('[data-stat="' + id + '"]')
      await expect(stat('volume')).toContainText('CNY')
      await expect(stat('fees')).toContainText('125.00')
      await expect(stat('slippage')).toContainText('52.00')
      await expect(stat('cost')).toContainText('177.00')
      await expect(analysis.locator('.kc-venue-bars button')).toHaveCount(3)
      await shot(page, 'cn-execution')
      await test.step('L4 A07 按日和按月查看同一批成交，拖选后返回原始成交', async () => {
        const trend = analysis.getByRole('group', { name: '成交趋势周期' })
        await trend.getByText('月', { exact: true }).click()
        await expect(analysis.locator('.kc-volume-change')).toContainText(/\d{4}-\d{2}/)
        await button('场所月对比').click()
        const matrix = analysis.getByRole('table', { name: '场所与品种月度损耗' })
        const asset = '689990.XSHG'
        const monthRow = matrix.getByRole('row').filter({ hasText: asset })
        const sampleCount = records.filter((f) => f.instrument_id === asset).length
        expect(sampleCount).toBeGreaterThan(0)
        await expect(monthRow).toContainText('上交所')
        await expect(monthRow.getByRole('button')).toContainText(String(sampleCount) + ' 笔')
        await shot(page, 'cn-monthly-markets')
        await monthRow.getByRole('button').click()
        await expect(analysis.getByRole('table', { name: '成交明细' }).locator('tbody tr')).toHaveCount(sampleCount)
        await expect(analysis.getByRole('button', { name: /全部场所/ })).toContainText(asset)
        await button('返回图表').click()
        await analysis.getByRole('button', { name: /全部场所/ }).click()
        await analysis.getByRole('button', { name: /\d{4}-\d{2}-\d{2} – .*×/ }).click()
        await trend.getByText('日', { exact: true }).click()
        await expect(analysis.locator('.kc-volume-change')).toContainText(/\d{4}-\d{2}-\d{2}/)
        await button('场所日对比').click()
        const daily = analysis.getByRole('table', { name: '场所与品种日度损耗' })
        await analysis.getByRole('group', { name: '场所对比指标' }).getByText('手续费', { exact: true }).click()
        await expect(daily.getByRole('row').filter({ hasText: asset })).toContainText('笔')
        await button('场所日对比').click()
        const day = analysis.locator('[data-calendar="day"] [data-slot="distribution-bin"]').first()
        await day.click()
        await expect(day).toHaveAttribute('aria-pressed', 'true')
        await shot(page, 'cn-calendar')
        await stat('volume').getByRole('button').click()
        await expect(analysis).toHaveAttribute('data-view', 'fills')
        await button('返回图表').click()
        await day.press('Escape')
        await trend.getByText('分时', { exact: true }).click()
        await expect(stat('cost')).toContainText('177.00')
      })
      await test.step('可用率明细标明采样品种，切回场所图不改变成交口径', async () => {
        await button('观测记录').click()
        const observations = analysis.locator('.kc-venue-observations')
        for (const name of ['按日观测', '按月观测', '返回中断记录']) {
          await observations.getByRole('button', { name, exact: true }).first().click()
        }
        await expect(observations.locator('[data-observed-ms]')).toHaveCount(3)
        for (const venue of ['.XSHG', '.XSHE', '.BJSE']) await expect(observations).toContainText(venue)
        await expect(stat('cost')).toContainText('177.00')
        await button('观测记录').click()
        await expect(analysis.locator('.kc-venue-bars button')).toHaveCount(3)
      })
      await test.step('首次查看订单自动预览母单，不要先点一行才显示内容', async () => {
        await button('订单追踪').click()
        await expect(analysis.locator('.kc-order-list tr[data-selected=true]')).toContainText('CN-16')
        await expect(analysis.locator('.kc-exec-detail')).toContainText('CN-16-2')
        await expect(stat('order-cost')).toContainText('25 CNY')
        const audit = analysis.locator('summary').filter({ hasText: '子单执行核查' })
        await audit.click()
        const children = analysis.getByRole('table', { name: '子单执行核查' })
        await expect(children).toContainText('CN-16-1')
        const pacing = audit.locator('..')
        await expect(pacing).toContainText('未提供分时计划')
        await expect(pacing).toContainText('子单回报 2')
        await expect(pacing).toContainText('有提交时间 2')
        await expect(children).toContainText('提交间隔')
        await expect(children.getByRole('row').filter({ hasText: 'CN-16-2' })).toContainText('1000 ms')
        await audit.click()
        await shot(page, 'cn-parent')
        await button('场所分析').click()
      })
      await test.step('从笔记本到 4K，成交分布、场所和耗时在首屏，筛选栏与图表不横向溢出', async () => {
        for (const [width, height] of [
          [1280, 720],
          [1920, 1080],
          [3840, 2160],
          [1600, 1000],
        ] as const) {
          await page.setViewportSize({ width, height })
          const charts = analysis.locator('.k-sunburst-plot, .k-dist-plot, .kc-venue-bars, .k-latency')
          await expect(charts).toHaveCount(4)
          for (const chart of await charts.all()) await expect(chart).toBeInViewport({ ratio: 1 })
          await expect
            .poll(
              () =>
                analysis
                  .locator('.kc-analytics-nav, .k-stat-list, .kc-market-volume, .kc-venue-bars, .k-latency')
                  .evaluateAll((items) =>
                    items.filter((item) => item.scrollWidth > item.clientWidth + 1).map((item) => item.className),
                  ),
              { message: String(width) + ' × ' + height },
            )
            .toEqual([])
          const trend = analysis.getByRole('group', { name: '成交趋势周期' })
          await expect
            .poll(async () => {
              const period = await trend.boundingBox()
              const legend = await analysis.locator('.k-sunburst-list').boundingBox()
              return !!period && !!legend && period.x + period.width <= legend.x
            })
            .toBe(true)
          await shot(page, 'execution-' + width)
        }
      })
      await test.step('L4 A06 点列头按数值排序，选整行同时更新场所、成交和耗时', async () => {
        const linked = analysis.locator('summary').filter({ hasText: '仅看已关联子单' })
        await linked.click()
        await test.step('L4 A09 关联子单按订单号核对，不把母单重复计入', async () => {
          const breakdown = analysis.getByRole('table', { name: '子单结果分布' })
          await expect(breakdown.locator('tbody tr')).toHaveCount(1)
          await expect(breakdown.locator('tbody td').last().locator('summary')).toHaveText('2')
          await breakdown.locator('summary').click()
          await expect(breakdown.getByRole('button')).toHaveCount(2)
          const ids = (await breakdown.getByRole('button').allInnerTexts()).map((label) => label.split(' · ')[0]).sort()
          expect(ids).toEqual(['CN-16-1', 'CN-16-2'])
        })
        await linked.click()
        const result = analysis.getByRole('table', { name: '子单与独立单结果' })
        const lenses = analysis.getByRole('group', { name: '场所对比' })
        for (const [choice, column, direction] of [
          ['高成本', '损耗率', 'descending'],
          ['低成交率', '有成交', 'ascending'],
          ['慢确认', 'P95', 'descending'],
        ] as const) {
          await lenses.getByRole('button', { name: choice }).click()
          await expect(result.locator('th[aria-sort="' + direction + '"]')).toContainText(column)
          await expect(result.locator('tbody tr')).toHaveCount(3)
          await shot(page, 'cn-venues-' + choice)
        }
        await lenses.getByRole('button', { name: '概览' }).click()
        const amount = result.locator('[data-sort-key="amount"]')
        await amount.click()
        await expect(result.locator('th[aria-sort="ascending"]')).toContainText('成交额')
        await expect(result.locator('tbody tr td:first-child')).toHaveText(['北交所', '深交所', '上交所'])
        await amount.click()
        await expect(result.locator('tbody tr td:first-child')).toHaveText(['上交所', '深交所', '北交所'])
        await result.getByRole('row').filter({ hasText: '深交所' }).getByText(shenzhen, { exact: true }).click()
        await expect(stat('volume')).toContainText(shenzhen)
        await expect(result.locator('tbody tr')).toHaveCount(3)
        await expect(result.getByRole('row').filter({ hasText: '上交所' })).toBeVisible()
        await expect(analysis.locator('.kc-venue-bars button')).toHaveCount(1)
        await expect(analysis.locator('.kc-latency-heading small')).not.toHaveText('n=29')
        await analysis.getByRole('button', { name: /全部场所/ }).click()
        await expect(stat('fees')).toContainText('125.00')
      })
      await test.step('蜂群图每一点回到一张委托，不用分位数代替单笔', async () => {
        await button('蜂群图').click()
        const swarm = analysis.locator('[data-slot="beeswarm"]')
        const dots = swarm.locator('circle[data-id]')
        await expect(dots).toHaveCount(29)
        await expect
          .poll(() => dots.evaluateAll((items) => items.every((dot) => Number(dot.getAttribute('r')) > 1)))
          .toBe(true)
        await swarm.press('Home')
        await swarm.press('Shift+ArrowRight')
        const filter = analysis.getByRole('button', { name: /耗时 .*ms ×/ })
        await expect(filter).toContainText('12 – 15 ms')
        await expect(stat('fees')).toContainText('10.00')
        await expect(stat('orders')).toContainText('2')
        await expect(dots).toHaveCount(29)
        await expect(analysis.locator('.kc-venue-bars button')).toHaveCount(1)
        await shot(page, 'cn-latency-brush')
        await swarm.press('Escape')
        await expect(stat('fees')).toContainText('125.00')
        await expect(filter).toHaveCount(0)
        // 真拖动：从 12 ms 左边拖到 17 和 21 ms 之间，跨四笔，原图仍提供全部点。
        const centers = await dots.evaluateAll((items) =>
          items
            .map((p) => {
              const rect = p.getBoundingClientRect()
              return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
            })
            .sort((a, b) => a.x - b.x),
        )
        await page.mouse.move(centers[0].x - 2, centers[0].y)
        await page.mouse.down()
        await page.mouse.move((centers[3].x + centers[4].x) / 2, centers[0].y, { steps: 6 })
        await page.mouse.up()
        await expect(stat('fees')).toContainText('20.00')
        await expect(stat('orders')).toContainText('4')
        await expect(dots).toHaveCount(29)
        await button('首笔').click()
        await expect(filter).toHaveCount(0)
        await expect(stat('fees')).toContainText('125.00')
        await expect(dots).toHaveCount(25)
        await button('确认').click()
        await expect(dots).toHaveCount(29)
        await swarm.press('Home')
        const dot = swarm.locator('circle[data-active=true]')
        await expect(dot).toHaveCount(1)
        const key = await dot.getAttribute('data-id')
        const [symbol, order] = JSON.parse(key!) as [string, string]
        await shot(page, 'cn-beeswarm')
        await swarm.press('Enter')
        const selectedOrder = analysis.locator('.kc-order-list tr[data-selected=true]')
        await expect(selectedOrder).toContainText(order)
        await expect(selectedOrder).toContainText(symbol)
        await button('场所分析').click()
      })
      await test.step('L4 A04 回报样本按确认、首笔、全成和拒单分开', async () => {
        const latency = analysis.locator('.kc-latency-heading')
        for (const [label, count] of [
          ['首笔', 25],
          ['全成', 25],
          ['拒单', 2],
          ['确认', 29],
        ] as const) {
          await latency.getByRole('button', { name: label, exact: true }).click()
          await expect(latency.locator('small')).toHaveText('n=' + count)
        }
      })
      await analysis.getByRole('button', { name: /异常订单/ }).click()
      const issues = analysis.getByRole('table', { name: '异常订单' })
      await expect(issues.locator('tbody tr')).toHaveCount(4)
      await analysis.getByRole('spinbutton', { name: '未更新秒数' }).fill('10')
      await expect(issues).toContainText('超过未更新时长')
      await shot(page, 'cn-alerts')
      await test.step('待处理与终态分开，筛一个机器人后仍能回到全部回报', async () => {
        const scope = analysis.getByRole('group', { name: '处置状态' })
        await scope.getByRole('button', { name: /^待处理/ }).click()
        await expect(issues).toContainText('超过未更新时长')
        await expect(issues).not.toContainText('TR-12')
        await scope.getByRole('button', { name: /^已结束/ }).click()
        await expect(issues).toContainText('TR-12')
        await expect(issues).not.toContainText('超过未更新时长')
        await analysis.getByRole('combobox', { name: '按机器人筛选' }).click()
        await page.getByRole('option', { name: /^trend-sim/ }).click()
        await expect(issues).toContainText('TR-12')
        await expect(issues).not.toContainText('cn-core')
        await shot(page, 'cn-issue-filter')
        await analysis.getByRole('combobox', { name: '按机器人筛选' }).click()
        await page.getByRole('option', { name: '全部机器人' }).click()
        await scope.getByRole('button', { name: /^全部/ }).click()
      })
      await analysis.getByRole('spinbutton', { name: '未更新秒数' }).clear()
      await issues.getByRole('button', { name: 'TR-12', exact: true }).click()
      await expect(analysis.getByRole('combobox', { name: '选择实例' })).toContainText('trend-sim')
      await expect(analysis.locator('.kc-exec-detail')).toContainText('模拟拒单')
      await test.step('拒单详情只列当前实例回执，已请求和失败分别显示，处置需进入原监控', async () => {
        const summary = analysis.locator('summary').filter({ hasText: '实例处置与回执' })
        await summary.click()
        const receipts = analysis.getByRole('table', { name: '实例干预回执' })
        await expect(receipts).toContainText('已请求')
        await expect(receipts).toContainText('失败')
        await expect(receipts).toContainText('参数未生效')
        await expect(receipts).not.toContainText('隔离实例操作')
        await expect(analysis.getByRole('button', { name: '前往实例处置' })).toBeEnabled()
        await summary.click()
      })
      await button('场所分析').click()
      await expect(analysis).toContainText('25/25')
      await expect(stat('fees')).toContainText('7.50')
      await expect(stat('volume')).toContainText('USDT')
      await expect(analysis.locator('.kc-venue-bars button')).toHaveCount(3)
      await shot(page, 'multi-market')
      await test.step('缺费时仍可查成交与滑点，明确零费保留为零，不拿小计冒充损耗', async () => {
        await analysis.getByRole('combobox', { name: '选择实例' }).click()
        await page.getByRole('option', { name: 'revert-sim', exact: true }).click()
        await expect(stat('fees')).toContainText('缺 1 笔手续费')
        await expect(stat('cost').locator('.k-stat-value')).toHaveText('—')
        await expect(stat('slippage').locator('.k-stat-value')).not.toHaveText('—')
        await stat('orders').getByRole('button').click()
        const table = analysis.getByRole('table', { name: '成交明细' })
        const feeRow = (id: string) => table.getByRole('row').filter({ hasText: id }).getByRole('cell')
        await expect(feeRow('RV-02').nth(8)).toHaveText('未回报')
        await expect(feeRow('RV-02').last()).toHaveText('—')
        await expect(feeRow('RV-03').nth(8)).toHaveText('0')
        await shot(page, 'fee-coverage')
        await stat('fees').getByRole('button').click()
        const unreported = analysis.getByRole('button', { name: /手续费缺口 · 1\/5 笔/ })
        await expect(unreported).toBeVisible()
        await expect(table.locator('tbody tr')).toHaveCount(1)
        await expect(table).toContainText('RV-02')
        await unreported.click()
        await expect(table.locator('tbody tr')).toHaveCount(5)
        await expect(feeRow('RV-03').nth(8)).toHaveText('0')
        await table.getByRole('button', { name: 'RV-03', exact: true }).click()
        await analysis.locator('.kc-exec-detail').getByRole('button', { name: '订单追踪', exact: true }).click()
        const trace = page.getByRole('dialog', { name: /订单追踪/ })
        await expect(trace.getByTestId('order-trace-head')).toContainText('RV-03')
        await expect(trace.getByRole('group', { name: '本单执行损耗' })).toContainText('手续费 0 USDT')
        await expect(trace.locator('[data-stage="fill"]')).toContainText('费用 0 USDT')
        await expect(trace.locator('[data-stage="ledger"]')).toContainText('费用 0 USDT')
        await expect(trace.getByRole('table', { name: '逐笔成交' })).toContainText('0 USDT')
        await expect(trace).not.toContainText('手续费未回报')
        await expect(trace).not.toContainText('缺 1 笔手续费')
        await page.keyboard.press('Escape')
        await expect(trace).toBeHidden()
      })
      await analysis.getByRole('button', { name: /异常订单/ }).click()
      await issues.getByRole('button', { name: 'CN-26', exact: true }).click()
      await expect(analysis.locator('.kc-exec-detail')).toContainText('CN-26')
      await button('场所分析').click()
      await expect(stat('fees')).toContainText('125.00')
      const bins = analysis.locator('[data-slot="distribution-bin"]')
      await expect(analysis.locator('[data-slot="distribution-scale"]')).toBeVisible()
      await bins.nth(2).dragTo(bins.first())
      const pressed = analysis.locator('[data-slot="distribution-bin"][aria-pressed="true"]')
      await expect(pressed).toHaveCount(3)
      await expect(stat('fees')).toContainText('20.00')
      await shot(page, 'cn-brush')
      await bins.first().press('Escape')
      await expect(pressed).toHaveCount(0)
      await bins.first().press('Shift+ArrowRight')
      await expect(pressed).toHaveCount(2)
      await bins.first().press('Escape')
      await expect(stat('fees')).toContainText('125.00')
      await test.step('点任一指标，洞察卡和指标栏使用同一口径，数量不加货币单位', async () => {
        const card = analysis.locator('[data-slot="ai-insight-card"]')
        for (const [id, label, value] of [
          ['volume', '成交额', cash(cents())],
          ['orders', '成交订单', '25'],
          ['average', '平均每单', cash(cents() / 25)],
          ['fees', '手续费', '125.00'],
          ['slippage', '滑点', '52.00'],
        ] as const) {
          await stat(id).getByRole('button').click()
          await expect(card).toContainText(label)
          await expect(card.locator('.k-insight-value b')).toHaveText(value)
          await expect(card.locator('path[data-series=value]')).toHaveCount(1)
          if (id === 'orders') await expect(card).not.toContainText('CNY')
        }
      })
      await stat('cost').getByRole('button').click()
      const fills = analysis.getByRole('table', { name: '成交明细' })
      await expect(fills.locator('tbody tr')).toHaveCount(25)
      await test.step('洞察的金额、时点、品种和场所都联动同一个明细表', async () => {
        const insight = analysis.locator('[data-slot="ai-insight-card"]')
        await expect(insight).toContainText('177.00')
        await expect(insight.getByRole('listitem')).toHaveCount(3)
        await expect(insight.locator('[data-series="value"]')).toHaveAttribute('d', /^M/)
        await shot(page, 'cn-insight')
        await insight.getByRole('button', { name: '按品种' }).click()
        await expect(insight.getByRole('status')).toContainText('按品种')
        const firstDriver = insight.getByRole('listitem').first().getByRole('button')
        const symbol = await firstDriver.locator('[title]').getAttribute('title')
        await firstDriver.click()
        await expect(analysis.getByRole('button', { name: /全部场所/ })).toContainText(symbol!)
        await expect(fills.locator('tbody tr')).not.toHaveCount(0)
        await expect(fills.locator('tbody tr').filter({ hasNotText: symbol! })).toHaveCount(0)
        await analysis.getByRole('button', { name: /全部场所/ }).click()
        await expect(fills.locator('tbody tr')).toHaveCount(25)
        await insight.getByRole('button', { name: '按场所' }).click()
        await insight.getByRole('button', { name: /深交所/ }).click()
        await expect(stat('volume')).toContainText(shenzhen)
        await expect(fills.locator('tbody tr').filter({ hasNotText: '.XSHE' })).toHaveCount(0)
        await analysis.getByRole('button', { name: /全部场所/ }).click()
        const plot = insight.locator('[data-slot=insight-plot]')
        await plot.press('Home')
        await plot.press('Enter')
        await expect(stat('fees')).toContainText('10.00')
        await expect(fills.locator('tbody tr')).toHaveCount(2)
        await shot(page, 'cn-insight-filter')
        await analysis.getByRole('button', { name: /\d+:\d+:\d+ – .*×/ }).click()
        await expect(fills.locator('tbody tr')).toHaveCount(25)
        await expect(stat('cost')).toContainText('177.00')
      })
      if (process.env.KATANAUI_DIR && process.env.E2E_DEV === '1')
        await test.step('A2UI 的成交分布、执行路径、交接和洞察按成交号与台账双向联动', async () => {
          const toggle = button('成交联动 · A2UI')
          await toggle.click()
          const story = analysis.locator('.kc-fill-links')
          const points = story.locator('[data-slot="beeswarm"] circle[data-id]')
          await expect(points).toHaveCount(25)
          await fills.getByRole('button', { name: 'CN-16-1', exact: true }).click()
          await expect(story.locator('[data-slot="beeswarm"] [data-id*="CN-16-1"]')).toHaveAttribute(
            'data-active',
            'true',
          )
          await expect(story.locator('[data-slot="agent-handoffs"] [data-selected]')).toHaveCount(1)
          for (const slot of ['branch-graph', 'beeswarm', 'agent-handoffs', 'ai-insight-card']) {
            await expect(story.locator('[data-slot="' + slot + '"]')).toBeInViewport()
          }
          // 命中检测由整块绘图区处理，SVG 圆点不接收指针事件。
          const plot = story.locator('[data-slot="beeswarm"]')
          const dot = plot.locator('circle[data-id*="CN-16-2"]')
          await expect.poll(() => dot.evaluate((el) => Number(el.getAttribute('r')))).toBeGreaterThan(1)
          const position = await dot.evaluate((el) => {
            const point = el.getBoundingClientRect()
            const rect = el.closest('[data-slot="beeswarm"]')!.getBoundingClientRect()
            return { x: point.left + point.width / 2 - rect.left, y: point.top + point.height / 2 - rect.top }
          })
          await plot.click({ position })
          await expect(fills.locator('tr[data-selected="true"]')).toContainText('CN-16-2')
          await expect(story.getByRole('option', { selected: true })).toContainText('CN-16-2')
          await expect(story.getByRole('option', { selected: true })).toBeInViewport()
          await expect(fills.locator('tbody tr')).toHaveCount(25)
          const linkedGrid = story.getByRole('grid', { name: /联动成交明细/ })
          await expect(linkedGrid.locator('[aria-current="true"]')).toContainText('CN-16-2')
          await linkedGrid.getByRole('row').filter({ hasText: 'CN-16-1' }).first().click()
          await expect(fills.locator('tr[data-selected="true"]')).toContainText('CN-16-1')
          await expect(story.getByRole('option', { selected: true })).toContainText('CN-16-1')
          await shot(page, 'cn-a2ui-linked')
          await toggle.click()
        })
      await fills.getByRole('button', { name: 'CN-16-2', exact: true }).click()
      await expect(analysis.locator('.kc-exec-detail')).toContainText('CN-16-2')
      const detail = analysis.locator('.kc-exec-detail')
      const progress = analysis.getByRole('table', { name: '父子单进度' })
      const cnChild = progress.getByRole('row').filter({ hasText: 'CN-16-2' })
      // 模拟收盘价随交易日变化，成交前报价固定低一分。
      const price = Number(market!.orders.find((x) => x.client_order_id === 'CN-16-2')!.avg_px)
      await expect(cnChild).toContainText(String(price))
      await expect(cnChild).toContainText((100 / (price - 0.01)).toFixed(2))
      await expect(cnChild).toContainText('成交前价')
      await expect(detail).toContainText('存档覆盖完整')
      await expect(detail).toContainText('合格逐笔 4 · 限价外 1')
      // 两笔子单合格逐笔的均价比限价低半分，第二笔成交 1000 股。
      await expect(detail).toContainText(/VWAP [\d.]+ · 5(?:\.0+)? CNY/)
      await expect(detail).toContainText('TWAP')
      await expect(stat('order-average')).toContainText('成交前价')
      await expect(stat('order-slippage')).toContainText('10 CNY')
      await expect(stat('order-cost')).toContainText('15 CNY')
      await expect(stat('order-cost')).toContainText('含手续费 5 CNY')
      await expect(detail).toContainText('缺有效前后盘口')
      await test.step('L4 A13 同一笔成交按全部市场量与限价内可成交量核对，实际逐笔和盘口不混算', async () => {
        await expect(stat('interval-quantity')).toContainText('1000')
        await expect(stat('interval-participation')).toContainText('28.57%')
        await expect(stat('eligible-participation')).toContainText('33.33%')
        const phases = detail.getByRole('button', { name: '按限价分段核查' })
        await phases.click()
        const segment = detail.getByRole('table', { name: '分段执行成本' }).locator('tbody tr').first()
        await expect(segment).toContainText('33.33%')
        await expect(segment.getByRole('cell').nth(6)).toHaveText('5')
        await expect(segment.getByRole('cell').nth(8)).toHaveText('10')
        await segment.getByRole('button').click()
        await expect(detail).toContainText('该段成交')
        await phases.click()
        await detail.getByLabel('观察间隔（毫秒）').fill('500')
        await detail.getByRole('button', { name: '读取后续行情' }).click()
        await expect(detail.locator('td[data-markout]')).toContainText('+500 ms')
        await expect(detail.locator('td[data-markout]')).toContainText('bp')
        await shot(page, 'cn-participation')
      })
      await detail.locator('summary').filter({ hasText: '市场逐笔' }).click()
      await expect(detail.getByRole('table', { name: '市场逐笔' }).locator('tbody tr')).toHaveCount(5)
      await shot(page, 'cn-interval')
      await test.step('未拿到交易所对账单时不误报已核平，切回仍是同一子单', async () => {
        await button('成交核对').click()
        const check = analysis.getByRole('region', { name: '当前订单核对' })
        await expect(check).toContainText('CN-16-2')
        await expect(check).toContainText('该账户暂无成交核对记录')
        await expect(check).not.toContainText('已核平')
        await button('订单执行偏差').click()
        await expect(detail).toContainText('CN-16-2')
      })
      await test.step('策略汇总只取一张母单，能切换区间基准并回到原始成交', async () => {
        await button('策略基准').click()
        const versus = analysis.getByRole('table', { name: '策略基准对照' })
        const family = versus.getByRole('row').filter({ has: page.getByRole('button', { name: 'CN-16', exact: true }) })
        // 以限价范围内的逐笔为准，1500 股乘以半分，手续费另计两次。
        await expect(family.getByRole('cell').nth(1)).toHaveText('7.50', { timeout: 30000 })
        await expect(family.getByRole('cell').nth(3)).toHaveText('10.00')
        await expect(family.getByRole('cell').nth(4)).toHaveText('17.50')
        const follow = family.locator('[data-mark-coverage]')
        await test.step('L4 A10 切换观察时点，缺失样本不沿用前值', async () => {
          await expect(follow).toHaveAttribute('data-mark-coverage', '2/2')
          await expect(follow).toHaveText((100 / price).toFixed(2))
          await button('盘口中价').click()
          await expect(follow).toHaveAttribute('data-mark-coverage', '0/2')
          await expect(follow).toContainText('0/2')
          await expect(stat('after')).toContainText('盘口中价')
          await expect(stat('after').locator('.k-stat-value')).toHaveText('—')
          await button('逐笔价').click()
          await expect(follow).toHaveText((100 / price).toFixed(2))
          await shot(page, 'cn-markouts')
          await button('时点对照').click()
          const at = (ms: number) => family.locator('[data-markout-ms="' + ms + '"]')
          await expect(at(500)).toHaveAttribute('data-mark-coverage', '2/2')
          // 第一笔一秒后是第二笔的前一条市价。第二笔一秒后没有同源逐笔，不能沿用 500 ms 的价格。
          await expect(at(1000)).toHaveAttribute('data-mark-coverage', '1/2', { timeout: 30000 })
          await expect(at(1000)).toContainText((-100 / price).toFixed(2))
          await expect(at(5000)).toContainText('0/2')
          await versus.getByRole('button', { name: '1 s', exact: true }).click()
          await expect(stat('after')).toContainText('+1 s')
          await expect(detail.getByRole('textbox', { name: '观察间隔（毫秒）' })).toHaveValue('1000')
          await button('盘口中价').click()
          await expect(at(1000)).toHaveAttribute('data-mark-coverage', '0/2')
          await button('逐笔价').click()
          await expect(at(1000)).toHaveAttribute('data-mark-coverage', '1/2')
          await shot(page, 'cn-multi-markouts')
          await button('时点对照').click()
          await expect(follow).toHaveAttribute('data-mark-coverage', '2/2')
        })
        // 这批场内成交有逐笔价，没有当时的买一卖一。不能把限价外成交当成对手价证据。
        await button('按限价分组').click()
        const unknown = versus.locator('tbody[data-constraint="unknown"]')
        await expect(unknown).toContainText('盘口不足')
        await expect(unknown.getByRole('button', { name: 'CN-16', exact: true })).toHaveCount(1)
        await expect(versus.locator('tbody[data-constraint="blocked"]')).toHaveCount(0)
        await expect(family.getByRole('cell').nth(4)).toHaveText('17.50')
        await button('按限价分组').click()
        await expect(versus.locator('tbody[data-constraint]')).toHaveCount(0)
        await expect(versus.getByText('CN-16-2', { exact: true })).toHaveCount(0)
        await button('区间均价 · 按时').click()
        await expect(versus).toContainText('TWAP')
        await button('原始基准').click()
        await expect(family.getByRole('cell').nth(1)).toHaveText('15.00')
        await button('区间均价 · 按量').click()
        await family.getByRole('button', { name: 'CN-16', exact: true }).click()
        await expect(stat('order-cost')).toContainText('25 CNY')
        await expect(stat('benchmark-cost')).toContainText('VWAP')
        await expect(stat('benchmark-cost')).toContainText('17.5 CNY')
        const paired = versus.locator('tr[data-same-basis="before_fill"]')
        await expect(paired).toContainText('同批 22 笔')
        await expect(paired).toContainText('143.50')
        await analysis.getByRole('button', { name: /^未计入 \d+ 单/ }).click()
        await expect(versus.locator('tr[tabindex="-1"]')).toBeFocused()
        const groupCost = versus.locator('tr[data-total]').first().locator('td').nth(3)
        await expect
          .poll(async () => (await stat('cost').locator('.k-stat-value').innerText()) === (await groupCost.innerText()))
          .toBe(true)
        await button('原始基准').click()
        await expect(stat('benchmark-cost')).toHaveCount(0)
        await expect(paired).toHaveCount(0)
        await expect
          .poll(async () => (await stat('cost').locator('.k-stat-value').innerText()) === (await groupCost.innerText()))
          .toBe(true)
        await button('区间均价 · 按量').click()
        await shot(page, 'cn-benchmarks')
        await button('交易前试算').click()
        const scenarios = analysis.getByRole('table', { name: '规模与时长对照' })
        await expect(scenarios).toContainText('超出样本')
        await analysis.getByRole('textbox', { name: '预期毛收益' }).fill('20')
        const trial = scenarios.getByRole('row').nth(1).getByRole('cell')
        const estimated = Number(await trial.nth(6).innerText())
        expect(Number.isFinite(estimated)).toBe(true)
        expect(Number(await trial.nth(7).innerText())).toBeCloseTo(20 - estimated, 1)
        await shot(page, 'cn-pretrade')
        await button('分项试算').click()
        const parts = analysis.getByRole('table', { name: '历史可比成本分项' })
        await expect(parts.getByRole('row').nth(1)).toContainText('0/5')
        for (const [field, value] of [
          ['价差', '1'],
          ['时机', '2'],
          ['冲击', '3'],
          ['费率', '4'],
        ]) {
          await analysis.getByRole('textbox', { name: '假设' + field + ' bp', exact: true }).fill(value)
        }
        await expect(parts).toContainText('假设含费 bp')
        await expect(parts.getByRole('row').nth(1).getByRole('cell').nth(9)).toHaveText('10.00')
        await shot(page, 'cn-cost-components')
        await button('清除假设').click()
        await expect(parts).toContainText('历史含费 bp')
        await button('分项试算').click()
        await test.step('L4 T04 历史校准、留出检验、回填时长与参与率', async () => {
          await button('历史校准').click()
          const calibration = analysis.getByRole('table', { name: '时长与参与率校准' })
          const target = calibration.getByRole('row').filter({ hasText: '50%' }).first()
          await expect(target).toBeVisible()
          const training = target.getByRole('cell')
          const duration = await training.nth(1).innerText()
          const ceiling = await training.nth(2).innerText()
          await expect(training.nth(3)).toHaveText(/\d+\/\d+/)
          await expect(training.nth(4)).toHaveText(/\d+\/\d+/)
          const goal = analysis.getByRole('group', { name: '校准目标' })
          await goal.getByRole('button', { name: '最低历史损耗' }).click()
          await expect(calibration).toContainText('参考单含费 P90')
          await expect(training.nth(3)).toHaveText(/\d+\/\d+/)
          await goal.getByRole('button', { name: '最短时长' }).click()
          await expect(training.nth(1)).toHaveText(duration)
          await shot(page, 'cn-execution-calibration')
          const details = analysis.locator('summary').filter({ hasText: '留出期误差核查' })
          await details.click()
          await expect(analysis.getByRole('table', { name: '留出期逐单误差' })).toBeVisible()
          await details.click()
          await target.getByRole('button', { name: '填入试算' }).click()
          await expect(trial.nth(1)).toHaveText(duration)
          await expect(trial.nth(2)).toHaveText(ceiling.replace('%', ''))
          await expect(analysis.getByRole('textbox', { name: '预期毛收益' })).toHaveValue('20')
        })
        const limit = analysis.getByRole('spinbutton', { name: '参与上限' })
        await limit.fill('100')
        await limit.press('Enter')
        const source = analysis.locator('.kc-cost-chips').filter({ hasText: '本次参考订单' }).getByRole('button')
        await expect(source).toHaveCount(5)
        const reference = await source.first().innerText()
        await source.first().click()
        await expect(detail).toContainText(reference)
        await family.getByRole('button', { name: 'CN-16', exact: true }).click()
        await button('父子单进度').click()
        await cnChild.getByRole('button').click()
        await expect(detail).toContainText('CN-16-2')
      })
      await test.step('父单、两张子单和成交在分支与回放之间传递选择', async () => {
        await button('执行路径').click()
        const graph = analysis.getByRole('listbox', { name: '父子单与成交' })
        await expect(graph.getByRole('option', { name: /买入 CN-16-1 · 子单/ })).toBeVisible()
        await expect(graph.getByRole('option', { name: /买入 CN-16-2 · 子单/ })).toBeVisible()
        await expect
          .poll(() =>
            graph.getByRole('option').evaluateAll((items) => items.every((el) => getComputedStyle(el).opacity === '1')),
          )
          .toBe(true)
        await shot(page, 'cn-branch')
        await graph.getByRole('option', { name: /买入 CN-16 · 母单/ }).click()
        await button('回放').click()
        await analysis.getByRole('slider', { name: '定位订单回报' }).press('End')
        await expect(analysis.getByRole('group', { name: '回放成交' })).toContainText('执行损耗 25')
        await button('分支').click()
        await graph.getByRole('option', { name: /买入 CN-16-1 · 子单/ }).click()
        await expect(analysis.locator('.kc-order-list tr[data-selected=true]')).toContainText('CN-16-1')
        await button('回放').click()
        const timeline = analysis.getByRole('slider', { name: '定位订单回报' })
        await timeline.press('End')
        await expect(timeline).toHaveAttribute('aria-valuetext', /成交/)
        await expect(analysis.locator('.kc-journey-events [aria-pressed=true]')).toContainText('成交')
        const replay = analysis.getByRole('group', { name: '回放成交' })
        await expect(replay).toContainText('累计成交 500')
        await expect(replay).toContainText('执行损耗 10')
        await button('整张母单').click()
        await expect(replay).toContainText('累计成交 500')
        await timeline.press('End')
        await expect(replay).toContainText('累计成交 1500')
        await expect(replay).toContainText('执行损耗 25')
        await replay.getByRole('button', { name: /成交明细/ }).click()
        const executions = replay.getByRole('table', { name: '成交明细' })
        await expect(executions.locator('tbody tr')).toHaveCount(2)
        await expect(executions.locator('tbody tr td:last-child')).toHaveText(['10', '15'])
        await shot(page, 'cn-replay-costs')
        await executions.getByRole('button', { name: 'CN-16-1' }).click()
        await expect(analysis.locator('.kc-order-list tr[data-selected=true]')).toContainText('CN-16-1')
        await expect(executions.locator('tbody tr')).toHaveCount(1)
        await button('当前子单').click()
        await timeline.press('Home')
        await expect(replay).toContainText('累计成交 0')
        await expect(replay.getByRole('button', { name: /成交明细/ })).toHaveCount(0)
        await analysis.locator('[data-slot="agent-handoffs"]').getByRole('button', { name: '播放' }).click()
        await expect(
          analysis.locator('[data-slot="agent-handoffs"]').getByRole('button', { name: '暂停' }),
        ).toBeVisible()
        await shot(page, 'cn-handoff')
        await button('订单执行偏差').click()
        await expect(analysis.locator('.kc-exec-detail')).toContainText('CN-16-1')
      })
      await button('策略盈亏').click()
      await button('限额与回撤').click()
      const limits = analysis.getByRole('table', { name: '策略限额与回撤' })
      const growth = limits.getByRole('row').filter({ hasText: 'cn-growth' })
      await expect(growth).toContainText('200,000 CNY')
      await expect(limits.getByRole('row').filter({ hasText: 'cn-core' })).toContainText('850,000 CNY')
      await expect(limits.getByRole('row').filter({ hasText: 'trend-sim' })).not.toContainText('CNY')
      await shot(page, 'strategy-limits')
      await button('盈亏贡献').click()
      const legs = analysis
        .getByRole('table', { name: '策略持仓归属' })
        .getByRole('row')
        .filter({ hasText: '689990.XSHG' })
      await expect(legs).toHaveCount(2)
      const attribution = analysis.getByRole('table', { name: '策略持仓归属' })
      await expect(attribution.getByRole('row').filter({ hasText: 'BTCUSDT-PERP.BINANCE' })).toContainText('USDT')
      await expect(attribution).not.toContainText('币种未知')
      await expect(legs.filter({ hasText: 'cn-growth' })).toContainText('CNY')
      const attributedShares = new Map<string, number>()
      for (const strategy of ['cn-core', 'cn-growth']) {
        const cells = legs.filter({ hasText: strategy }).getByRole('cell')
        await expect(cells.nth(0)).toHaveText('SIM-PORTFOLIO')
        await expect(cells.nth(4)).toHaveText(/^\d+ 股$/)
        attributedShares.set(strategy, Number.parseInt(await cells.nth(4).innerText(), 10))
      }
      await test.step('L4 S04 分币种核对账户浮盈和各持仓，手工仓位独列，差异不摊给机器人', async () => {
        const check = analysis.getByRole('table', { name: '账户浮盈核对' })
        for (const { currency, unrealized } of market!.pnl) {
          const row = check.locator('[data-pnl-currency="' + currency + '"]')
          await expect(row.locator('[data-pnl=account]')).toHaveText(unrealized)
          await expect(row.locator('[data-pnl=assigned]')).toHaveText(String(market!.assigned.get(currency)! / 100))
          await expect(row.locator('[data-pnl=unattributed]')).toHaveText(currency === 'CNY' ? '12.5' : '0')
          await expect(row.locator('[data-pnl=difference]')).toHaveText('0')
          await expect(row).toContainText('已核平')
        }
        const cny = check.locator('[data-pnl-currency=CNY]')
        market!.unattributed[0].unrealized = '10'
        await expect(cny.locator('[data-pnl=difference]')).toHaveText('2.5')
        await expect(cny).toContainText('待核对')
        await cny.scrollIntoViewIfNeeded()
        await shot(page, 'cn-pnl-reconciliation')
        market!.unattributed[0].unrealized = '12.5'
        await expect(cny).toContainText('已核平')
      })
      const daily = analysis.getByRole('table', { name: '今日执行损耗' })
      const today = market!.instances.filter((x) => x.fills_today > 0)
      if (!today.length) await expect(analysis).toContainText('今日暂无带时刻的成交')
      for (const instance of today) {
        const group = daily.getByRole('row').filter({ hasText: instance.id })
        await expect(group).toContainText('成交前价')
        await expect(group.getByRole('cell').nth(3)).toHaveText(String(instance.fills_today))
      }
      if (today.length) {
        const target = today[0]
        await daily
          .getByRole('row')
          .filter({ hasText: target.id })
          .getByRole('button', { name: /成交明细/ })
          .click()
        await expect(fills.locator('tbody tr')).toHaveCount(target.fills_today)
        await expect(analysis.getByRole('combobox', { name: '选择实例' })).toContainText(target.id)
        await button('策略盈亏').click()
      }
      if (today.find((x) => x.id === 'revert-sim')?.fills_today === 5) {
        const gap = analysis.getByRole('button', { name: /revert-sim · 缺 1 笔手续费/ })
        await expect(gap.locator('..')).toContainText('损耗小计')
        await gap.click()
        await expect(fills.locator('tbody tr')).toHaveCount(1)
        await expect(fills).toContainText('RV-02')
        await button('策略盈亏').click()
      }
      await shot(page, 'cn-strategy-legs')
      await test.step('L4 A02 跨策略按交易日、场所、品种和时段下钻，金额与实际成交严格同组', async () => {
        // 沪深模拟成交取最近完整交易日，隔夜也能从原始记录回查。
        const stamp = market!.tape.get('605990.XSHG')![0].time
        const iso = new Date(stamp).toISOString().slice(0, 10)
        const history = !market!.instances.find((x) => x.id === 'cn-core')?.fills_today
        if (history) {
          await analysis.getByRole('combobox', { name: '成交日（UTC）' }).click()
          await page.getByRole('option', { name: iso }).click()
        }
        const ledger = analysis.getByRole('table', { name: history ? '当日执行损耗' : '今日执行损耗' })
        const group = analysis.getByRole('group', { name: '损耗分组' })
        const dimension = (name: string) => group.getByRole('button', { name, exact: true })
        await dimension('执行方式').click()
        await ledger.getByRole('button', { name: /^父子单 · 算法未报 · CNY/ }).click()
        const children = ledger.getByRole('row').filter({ hasText: 'cn-core' })
        await expect(children.getByRole('cell').nth(6)).toHaveText('25.00')
        await children.getByRole('button', { name: /成交明细/ }).click()
        await expect(fills.locator('tbody tr')).toHaveCount(2)
        await expect(fills.locator('tbody tr').filter({ hasText: /CN-16-[12]/ })).toHaveCount(2)
        await expect(stat('cost')).toContainText('25.00')
        await shot(page, 'cn-method')
        await analysis.getByRole('button', { name: /执行方式 \/ 父子单/ }).click()
        await expect(fills.locator('tbody tr')).toHaveCount(25)
        await button('策略盈亏').click()
        await dimension('场所').click()
        const yuan = ledger.getByRole('row').filter({ hasText: 'CNY' })
        await expect(yuan).toHaveCount(3)
        await expect(yuan.first()).toContainText('成交前价')
        await shot(page, 'cn-venue-costs')
        await dimension('时段 · UTC').click()
        await expect(yuan.first()).toContainText('UTC')
        await dimension('品种').click()
        await ledger.getByRole('button', { name: /^689990.XSHG/ }).click()
        await expect(ledger).toContainText('cn-core')
        await expect(ledger).toContainText('cn-growth')
        await expect(ledger).not.toContainText('trend-sim')
        await shot(page, 'cn-cross-cost')
        const source = ledger.getByRole('row').filter({ hasText: 'cn-growth' })
        const count = Number(await source.getByRole('cell').nth(3).innerText())
        expect(count).toBeGreaterThan(0)
        const amount = await source.getByRole('cell').nth(6).innerText()
        await source.getByRole('button', { name: /成交明细/ }).click()
        await expect(fills.locator('tbody tr')).toHaveCount(count)
        await expect(fills.locator('tbody tr').filter({ hasNotText: '689990.XSHG' })).toHaveCount(0)
        const total = await fills.locator('tbody tr td:last-child').allInnerTexts()
        expect(total.reduce((sum, n) => sum + Number(n.replaceAll(',', '')), 0)).toBeCloseTo(
          Number(amount.replaceAll(',', '')),
          2,
        )
        await expect(analysis.getByRole('combobox', { name: '选择实例' })).toContainText('cn-growth')
        await shot(page, 'cn-cost-drill')
        await button('策略盈亏').click()
        await button('返回分组').click()
        await dimension('策略实例').click()
      })
      await legs.filter({ hasText: 'cn-core' }).getByRole('button', { name: '689990.XSHG' }).click()
      await expect(analysis.getByRole('button', { name: /全部场所/ })).toContainText('689990.XSHG')

      await button('组合资产').click()
      const stocks = analysis.getByRole('table', { name: 'A 股 · CNY' })
      await expect(stocks.locator('tbody tr')).toHaveCount(5)
      await expect(stocks).toContainText('北交所')
      await expect(stocks).toContainText('T+1 锁定')
      const star = stocks.getByRole('row').filter({ hasText: '689990' }).getByRole('cell')
      await expect(star.nth(2)).toHaveText('3200')
      await expect(star.nth(5)).toHaveText('200')
      const [held, available, locked, reserved] = (await star.allTextContents()).slice(2, 6).map(Number)
      expect(available + locked + reserved).toBe(held)
      expect(available).toBeGreaterThan(0)
      await expect(stocks).not.toContainText('USDT')
      const contracts = analysis.getByRole('table', { name: '合约 · USDT' })
      await expect(contracts.locator('tbody tr')).toHaveCount(3)
      for (const [venue, quantity] of [
        ['OKX', '3.49'],
        ['Binance', '0.76'],
        ['SIM1USDT', '0.45'],
      ]) {
        const row = contracts.getByRole('row').filter({ hasText: venue })
        await expect(row.getByRole('cell').nth(2)).toHaveText(quantity)
        await expect(row).toContainText('trend-sim')
      }
      // 引擎另报一笔没有合约乘数的持仓。只列原量，既不能丢也不能与台账重复计数。
      const unposted = analysis.getByRole('table', { name: '台账未列的引擎持仓' })
      await expect(unposted).toHaveCount(0)
      const unsizedPosition = {
        strategy_id: 'trend-sim',
        instrument_id: 'SIM3USDT-PERP.SIM',
        position_side: 'LONG',
        quantity: '2',
        avg_px_open: '120',
        realized_pnl: '0',
        unrealized_pnl: '0',
        ts_opened: Date.now(),
      }
      market!.positions.push(unsizedPosition)
      await expect(unposted).toContainText('SIM3USDT-PERP.SIM')
      await expect(unposted.locator('tbody tr')).toHaveCount(1)
      await expect(contracts.locator('tbody tr')).toHaveCount(3)
      const gem = stocks.getByRole('row').filter({ hasText: '309790' })
      await expect(gem).toContainText('cn-core')
      await expect(gem).toContainText('cn-growth')
      await shot(page, 'cn-assets')
      // 缺乘数持仓会把整户标为对账不符。结束异常场景后等下一帧正常持仓，再试算该户资金。
      expect(market!.positions.pop()).toBe(unsizedPosition)
      await expect(unposted).toHaveCount(0)
      await gem.getByRole('button', { name: 'cn-growth' }).click()
      await expect(analysis.getByRole('combobox', { name: '选择实例' })).toContainText('cn-growth')
      await expect(analysis.getByRole('button', { name: /全部场所/ })).toContainText('309790.XSHE')
      await expect(stat('fees')).toContainText('15.00')
      await expect(analysis.locator('.kc-exec-scroll tbody tr')).toHaveCount(1)
      await button('组合资产').click()
      const accountId = await analysis.locator('[data-portfolio-account]').getAttribute('data-portfolio-account')
      expect(accountId).toBeTruthy()
      await page.addInitScript((target) => {
        const key = 'katana.console.prefs.v1'
        const prefs = JSON.parse(localStorage.getItem(key) ?? '{}')
        localStorage.setItem(key, JSON.stringify({ ...prefs, targets: [target] }))
      }, market!.target(accountId!))
      await openApp(page)
      await runCommand(page, '运行中心')
      await center.locator('[data-instance="cn-core"]').click()
      await center.getByRole('button', { name: '组合资产', exact: true }).click()
      const weights = analysis.getByRole('table', { name: '组合权重对比' })
      await expect(weights.locator('tbody tr')).toHaveCount(5)
      const group = analysis.getByRole('group', { name: '按品种比较权重' })
      const p = weights.getByRole('row').filter({ hasText: '689990' }).getByRole('cell')
      await expect(p.nth(4)).toHaveText('17%')
      await expect(p.nth(7)).toHaveText('-200')
      await expect(p.nth(2)).toContainText('%')
      await expect
        .poll(async () => {
          const cells = await p.allTextContents()
          return Number.parseFloat(cells[2]) - Number.parseFloat(cells[3])
        })
        .toBeGreaterThan(0)
      await group.getByRole('button', { name: /^689990/ }).click()
      await expect(weights.locator('tbody tr')).toHaveCount(1)
      await button('显示全部品种').click()
      await expect(weights.locator('tbody tr')).toHaveCount(5)
      await shot(page, 'cn-targets')
      await test.step('组合矩阵只看差异，再由品种定位同一计划的权重和在途量', async () => {
        await button('矩阵').click()
        const matrix = analysis.getByRole('table', { name: '组合权重矩阵' })
        const toggle = analysis.getByRole('switch', { name: '只看差异' })
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-checked', 'true')
        const row = matrix.getByRole('row').filter({ hasText: '689990' })
        await expect(row).toContainText('17%')
        await shot(page, 'cn-matrix')
        await row.getByRole('rowheader').getByRole('button').click()
        await expect(weights.locator('tbody tr')).toHaveCount(1)
        await expect(p.nth(7)).toHaveText('-200')
        await button('显示全部品种').click()
      })
      await test.step('用实际权重、在途委托、目标权重计算单项偏离并定位对应明细', async () => {
        await button('偏离归因').click()
        const drift = analysis.getByRole('table', { name: '持仓偏离归因' })
        await expect(drift.locator('tbody tr')).toHaveCount(5)
        const change = stat('improvement')
        await expect(change).toContainText(/偏离收窄|偏离扩大|偏离不变/)
        await shot(page, 'cn-holding-drift')
        const driftItem = drift.getByRole('row').filter({ hasText: '689990' }).getByRole('cell')
        const adjustment = await driftItem.nth(6).innerText()
        const residual = await driftItem.nth(7).innerText()
        await button('试算缺口').click()
        const gaps = analysis.getByRole('table', { name: '再平衡试算缺口' })
        await expect(gaps.locator('tbody tr')).toHaveCount(5)
        const trial = gaps.getByRole('row').filter({ hasText: '689990' }).getByRole('cell')
        await expect(trial.nth(5)).toContainText('17%')
        await expect(trial.nth(7)).toHaveText(residual)
        const quantity = (text: string) => Number(text.replaceAll(',', '').replace('−', '-'))
        expect(quantity(await trial.nth(6).innerText()) + quantity(residual)).toBeCloseTo(quantity(adjustment), 4)
        await shot(page, 'cn-trial-gaps')
        await button('在途偏离').click()
        await drift.getByRole('button', { name: /查看 689990/ }).click()
        await expect(weights.locator('tbody tr')).toHaveCount(1)
        await expect(p.nth(7)).toHaveText('-200')
        await button('显示全部品种').click()
      })
      await test.step('试算目标遵守总权重和单项约束，调整成本后能返回原品种', async () => {
        await button('权重试算').click()
        const proposed = analysis.getByRole('table', { name: '约束下的组合权重' })
        await expect(proposed).toBeVisible({ timeout: 30000 })
        const names = proposed.getByRole('row').filter({ hasText: /XSHG|XSHE|BJSE/ })
        const max = analysis.getByRole('spinbutton', { name: '单项上限' })
        await test.step('L4 P01 目标合计与单项上限约束', async () => {
          await expect(names).toHaveCount(5)
          const sum = (await names.all()).map(async (row) =>
            Number((await row.getByRole('cell').nth(3).innerText()).replace('%', '')),
          )
          expect(Math.abs((await Promise.all(sum)).reduce((a, b) => a + b, 0) - 95)).toBeLessThan(0.3)

          await max.fill('10')
          await max.press('Enter')
          await expect(analysis).toContainText('按单项上限无法分完目标权重')
        })
        await max.fill('32')
        await max.press('Enter')
        await button('限制日跟踪误差').click()
        const threshold = analysis.getByRole('spinbutton', { name: '日跟踪误差上限' })
        await threshold.fill('0')
        await threshold.press('Enter')
        await expect(analysis).toContainText('日跟踪误差上限至少需要')
        await expect(proposed).toHaveCount(0)
        await max.fill('100')
        await max.press('Enter')
        await expect(proposed).toBeVisible()
        await expect(analysis.locator('[data-stat="tracking"] .k-stat-value')).toHaveText('0.000%')
        await shot(page, 'cn-tracking-cap')
        await test.step('L4 P02 连续权重满足零上限，整手后跟踪误差超额与贡献回加', () => roundedTracking(analysis))
        await button('限制日跟踪误差').click()
        await max.fill('32')
        await max.press('Enter')
        const fee = analysis.getByRole('spinbutton', { name: '假设单边成本' })
        await fee.fill('4')
        await fee.press('Enter')
        await expect(proposed).toBeVisible()
        const overview = analysis.getByRole('region', { name: '组合配置与归因' })
        await expect(overview.locator('.kc-portfolio-bars i')).toHaveCount(25)
        await overview.getByRole('group', { name: '贡献口径' }).getByText('相对目标').click()
        await expect(overview.getByRole('columnheader', { name: /相对目标/ })).toBeVisible()
        await expect
          .poll(() =>
            overview.evaluate((el) => {
              const total = Number(el.querySelector('[data-total-gain]')?.getAttribute('data-total-gain'))
              const cells = [...el.querySelectorAll('[data-gain]')]
              return (
                cells.length === 5 &&
                Math.abs(cells.reduce((v, c) => v + Number(c.getAttribute('data-gain')), 0) - total) < 1e-9
              )
            }),
          )
          .toBe(true)
        await overview.getByRole('group', { name: '贡献口径' }).getByText('绝对收益').click()
        await overview.getByRole('slider', { name: '区间收益' }).press('Home')
        await expect(overview.getByRole('slider', { name: '回撤' })).toHaveValue('0')
        await overview.getByRole('slider', { name: '回撤' }).press('End')
        await shot(page, 'cn-weight-solver')
        await button('整手约束').click()
        await expect(analysis.getByRole('status', { name: '整手约束结果' })).toBeVisible()
        await button('模拟再平衡').click()
        await expect(analysis.getByRole('table', { name: '分账户模拟资金' })).toBeVisible()
        const coverage = analysis.getByRole('spinbutton', { name: '卖出成交上限' })
        await coverage.fill('50')
        await coverage.press('Enter')
        const projected = analysis.getByRole('table', { name: '模拟后权重与缺口' })
        await expect(projected).toContainText('605990.XSHG')
        await expect(projected.getByRole('columnheader', { name: '调仓前权重' })).toBeVisible()
        await expect(projected.getByRole('columnheader', { name: '单项限额余量' })).toBeVisible()
        await button('联立整手约束').click()
        await expect(analysis.getByRole('status', { name: '模拟再平衡核对' })).toBeVisible()
        const balance = analysis.getByRole('table', { name: '分账户模拟资金' }).getByRole('cell').nth(1)
        await expect(balance).toHaveText(/^900,?000\.00$/)
        await expect(button('隔离撮合')).toBeEnabled()
        await button('隔离撮合').click()
        const matching = analysis.getByRole('region', { name: '再平衡隔离撮合' })
        const confirm = matching.getByRole('button', { name: '确认模拟委托' })
        await expect(confirm).toBeEnabled({ timeout: 15000 })
        await expect(matching.getByRole('table', { name: '隔离成交回报' })).toHaveCount(0)
        await confirm.click()
        await test.step('L4 P04 隔离改价成交、撤单及重连后核对资金、锁定量和目标差', async () => {
          await amendRebalance(matching)
          await matching.getByRole('button', { name: '撮合下一档' }).click()
          const receipt = matching.getByRole('table', { name: '隔离成交回报' })
          await expect(receipt.getByRole('row').nth(1)).toBeVisible()
          await expect(matching.getByRole('table', { name: '成交后目标缺口' }).getByRole('row')).toHaveCount(6)
          await expect(matching.getByRole('table', { name: '隔离账户结算' })).toContainText('CNY')
          await shot(page, 'portfolio-match')
          await reconcileGateway(matching)
          await expect(receipt.getByRole('row').nth(1)).toBeVisible()
        })
        await matching.getByRole('button', { name: '返回再平衡试算' }).click()
        await button('核对模拟后风险').click()
        await expect(analysis.getByRole('table', { name: '风险与尾部损失贡献' })).toBeVisible()
        await shot(page, 'portfolio-rebalance')
        await button('样本外回测').click()
        await expect(analysis.getByRole('table', { name: '资金规模与可成交量' })).toBeVisible()
        await analysis.getByRole('table', { name: '资金规模与可成交量' }).getByRole('button').last().click()
        await expect(analysis.getByRole('table', { name: '样本外风险与容量归因' })).toContainText('605990.XSHG')
        await analysis
          .getByRole('table', { name: '样本外风险与容量归因' })
          .getByRole('button', { name: '605990.XSHG' })
          .click()
        await expect(analysis.getByRole('table', { name: '样本外逐日成交与缺口' })).toBeVisible()
        await shot(page, 'portfolio-capacity')
        await button('流动性压力情景').click()
        const liquidity = analysis.getByRole('spinbutton', { name: '压力下日量保留' })
        await liquidity.fill('35')
        await liquidity.press('Enter')
        const stressed = analysis.getByRole('status', { name: '流动性压力结果' })
        await expect(stressed).toContainText('35%')
        await expect(stressed).toContainText('冲击成本')
        await expect(analysis.getByRole('table', { name: '样本外逐日成交与缺口' })).toContainText('实际参与率')
        await shot(page, 'portfolio-liquidity')
        await test.step('L4 P03 冻结策略版本与训练边界，逐事件重放至样本外末笔净值', () => frozenNav(analysis))
        await test.step('L4 P07 同版七档本金回放，对账费用、过零与日量瓶颈', () => capacityTurns(analysis))
        await button('流动性压力情景').click()
        await button('风险拆分').click()
        await analysis.getByRole('combobox', { name: '参考因子' }).click()
        await page.getByRole('option', { name: '605990.XSHG', exact: true }).click()
        await expect(analysis.getByRole('combobox', { name: '第二因子' })).toBeVisible()
        const contributions = analysis.getByRole('table', { name: '风险与尾部损失贡献' })
        const factor = contributions.getByRole('row').filter({ hasText: '605990.XSHG' })
        await expect(factor.getByRole('cell').nth(2)).toHaveText('1.000')
        await button('按交易规则').click()
        const legs = await contributions
          .getByRole('row')
          .filter({ hasText: /XSHG|XSHE|BJSE/ })
          .all()
        await test.step('L4 P06 持仓尾部损失与组合核对', async () => {
          expect(legs).toHaveLength(5)
          const losses = await Promise.all(
            legs.map(async (row) => Number(await row.getByRole('cell').last().innerText())),
          )
          const total = Number(await stat('tail').locator('.k-stat-value').innerText())
          expect(Math.abs(losses.reduce((sum, x) => sum + x, 0) - total)).toBeLessThan(0.04)
        })
        await button('持仓因子贡献').click()
        const risks = analysis.getByRole('table', { name: '持仓波动来源' })
        await expect(risks.getByRole('button', { name: /XSHG|XSHE|BJSE/ })).toHaveCount(5)
        await button('持仓因子贡献').click()
        await shot(page, 'cn-factor-risk')
        await button('风险拆分').click()
        await proposed.getByRole('button', { name: '689990.XSHG' }).click()
        await expect(weights.locator('tbody tr')).toHaveCount(1)
        await expect(p.nth(4)).toHaveText('17%')
        await button('显示全部品种').click()
      })
      await test.step('同一资产账户的策略、品种与收支项使用同一笔成交费用', async () => {
        await button('区间归因').click()
        const cash = analysis.getByRole('region', { name: '区间归因' })
        const detail = cash.getByRole('table', { name: '收支明细 · CNY' })
        await expect(detail.getByText('cn-growth').first()).toBeVisible()
        const total = await cash.locator('[data-stat="paid-fees"] .k-stat-value').first().innerText()
        expect(Number(total.replaceAll(',', ''))).toBeLessThan(0)
        for (const axis of ['按品种', '按收支项', '按策略']) {
          await cash.getByRole('button', { name: axis, exact: true }).click()
          await expect(detail.getByText('cn-core').first()).toBeVisible()
          await expect(cash.locator('[data-stat="paid-fees"] .k-stat-value').first()).toHaveText(total)
        }
        const ledger = cash.getByRole('region', { name: '持仓与成交归因' })
        const allocation = ledger.getByRole('table', { name: '持仓与成交分解' })
        await expect(allocation.locator('tbody tr')).toHaveCount(5)
        for (const field of ['exposure', 'risk']) {
          const cells = allocation.locator('[data-share="' + field + '"]')
          await expect(cells.first()).toContainText('%')
          const values = await cells.allTextContents()
          expect(Math.abs(values.reduce((n, v) => n + parseFloat(v), 0) - 100)).toBeLessThan(0.3)
        }
        const symbol = allocation.getByRole('button', { name: '605990' })
        await symbol.click()
        await expect(ledger.getByRole('table', { name: '关联成交' }).locator('tbody tr')).toHaveCount(
          await detail.locator('tbody tr').count(),
        )
        await expect(detail).not.toContainText('004998.XSHE')
        await symbol.click()
        await shot(page, 'cn-period-contributions')
        await cash.getByRole('button', { name: '历史行情回放', exact: true }).click()
        const replay = cash.getByRole('region', { name: '模拟权益回放' })
        await expect(replay.locator('[data-stat="paid-fees"] .k-stat-value')).toHaveText(total)
        const metric = (id: string) => replay.locator('[data-stat="' + id + '"] .k-stat-value')
        await expect(metric('gap')).toHaveText('0.00')
        const dd = await metric('drawdown').innerText()
        const sources = replay.getByRole('table', { name: '策略收益与风险分解' })
        await expect(sources.getByRole('button', { name: 'cn-growth' })).toBeVisible()
        await replay.getByRole('button', { name: '定位最大回撤' }).click()
        await expect(metric('net')).toHaveText(dd)
        await sources.getByRole('button', { name: 'cn-core' }).click()
        await expect(sources.getByRole('button', { name: 'cn-core' })).toHaveAttribute('aria-pressed', 'true')
        await replay.getByRole('button', { name: '恢复全段' }).click()
        await cash.getByRole('button', { name: '返回台账' }).click()
        await cash.getByRole('button', { name: '收益分期', exact: true }).click()
        const periods = cash.getByRole('table', { name: '分期收益与差额' })
        await expect(periods).toContainText('CNY')
        await cash.getByText('按月', { exact: true }).click()
        await expect(periods).toContainText('CNY')
        await periods.getByRole('button').first().click()
        await expect(cash.getByRole('button', { name: '取消分期筛选' })).toBeVisible()
        await cash.getByText('滚动核对', { exact: true }).click()
        const rolling = cash.getByRole('table', { name: '原币滚动收益' })
        await rolling.getByRole('button').first().click()
        await expect(cash.getByRole('button', { name: '取消分期筛选' })).toBeVisible()
        await expect(cash.getByRole('table', { name: '区间成交与开仓依据' })).toBeVisible()
        await shot(page, 'portfolio-rolling')
        await cash.getByRole('button', { name: '收起分期' }).click()
        await button('资金与权限').click()
        const funds = analysis.getByRole('region', { name: '资金与权限' })
        await expect(funds.getByRole('table', { name: '各账户资金与网关权限' })).toBeVisible()
        const limits = funds.getByRole('table', { name: '持仓来源与仓位限额' })
        await expect(limits).toContainText('cn-core')
        await expect(limits).toContainText('cn-growth')
        await funds.getByRole('button', { name: '资金占用明细', exact: true }).click()
        await expect(funds.getByRole('table', { name: '持仓可卖与交收占用' })).toContainText('605990')
        const reconciliation = funds
          .getByRole('table', { name: '持仓到账户浮盈核对' })
          .getByRole('row')
          .filter({ hasText: 'CNY' })
        await expect(reconciliation.getByRole('cell').nth(1)).toHaveText(
          market!.pnl.find((row) => row.currency === 'CNY')!.unrealized,
        )
        await expect(reconciliation.getByRole('cell').nth(4)).toHaveText('12.5')
        // 再次注入缺结算币和估值时刻的 SIM3 持仓，核对账户从已核平到待核实再恢复的全过程。
        await expect(reconciliation.getByRole('cell').last()).toHaveText('0')
        market!.positions.push(unsizedPosition)
        await expect(reconciliation.getByRole('cell').last()).toHaveText('—')
        expect(market!.positions.pop()?.instrument_id).toBe('SIM3USDT-PERP.SIM')
        await expect(reconciliation.getByRole('cell').last()).toHaveText('0')
        await funds.getByRole('button', { name: '模拟限额试算' }).click()
        await expect(funds.getByRole('table', { name: '模拟账户交易范围' })).toContainText('cn-core')
        const boundary = funds.getByRole('table', { name: '模拟限额临界值' })
        await test.step('L4 R03 名义额度与回撤线限制', async () => {
          await expect(boundary).toContainText('持仓名义')
          await expect(boundary).toContainText('850000')
          const notional = funds.getByRole('textbox', { name: '新增名义金额' })
          await notional.fill('-1')
          await expect(funds).toContainText('请输入非负金额')
          await notional.fill('900000')
          await funds.getByRole('textbox', { name: '新增亏损' }).fill('15000')
          await expect(boundary).toContainText('回撤线')
          await expect(funds.getByRole('table', { name: '模拟账户交易范围' })).toContainText('路由资格')
        })
        await shot(page, 'portfolio-capital')
        await funds.getByRole('button', { name: '收起限额试算' }).click()
        await button('账户持仓').click()
        await expect(analysis.locator('[data-portfolio-account]')).toHaveAttribute('data-portfolio-account', accountId!)
      })
      await test.step('L4 R06 跨账户敞口限定模拟账户，按品种下钻到原账户的持仓行', async () => {
        await button('跨账户敞口').click()
        const exposure = analysis.locator('.kc-account-exposure')
        await expect(exposure).toHaveAttribute('data-exposure-scope', 'sim')
        // 参考汇率异步到达。无汇率时 5 个股票或 3 个合约必须原币单列，不能拿初次渲染的覆盖数当基准。
        const expectCoverage = () =>
          expect
            .poll(() =>
              exposure.evaluate((root) => {
                const count = root.querySelector('[data-stat="included"] .k-stat-value')?.textContent
                const notes = Array.from(root.querySelectorAll('.kc-bo-notes span'), (n) => n.textContent ?? '')
                if (notes.some((n) => n.includes('持仓没有行情'))) return 'waiting'
                let accounted = 0
                for (const [ccy, n] of [
                  ['CNY', 5],
                  ['USDT', 3],
                ] as const) {
                  if (notes.some((note) => note.startsWith('1 ' + ccy + ' = '))) accounted += n
                  else if (
                    !notes.some((note) => note.includes('另有持仓') && note.includes(ccy) && note.includes('没有汇率'))
                  )
                    return 'missing ' + ccy
                }
                return count === accounted + '/8' ? 'reconciled' : count + ' vs ' + accounted
              }),
            )
            .toBe('reconciled')
        await expectCoverage()
        const pnlButton = exposure.getByRole('button', { name: '跨币种损益', exact: true })
        await pnlButton.click()
        const pnlTable = exposure.getByRole('table', { name: '跨币种损益明细' })
        await expect(pnlTable).toContainText('CNY')
        await expect(pnlTable).toContainText('USDT')
        await exposure.getByRole('combobox', { name: '损益展示币' }).click()
        await page.getByRole('option', { name: 'CNY', exact: true }).click()
        await expect(pnlTable.getByRole('columnheader').last()).toHaveText('CNY')
        await shot(page, 'portfolio-fx')
        await pnlButton.click()
        const stressButton = exposure.getByRole('button', { name: '跨币种持仓压力' })
        await stressButton.click()
        const stress = exposure.locator('[data-stress-by]')
        const breakdown = stress.getByRole('table', { name: '压力损失贡献' })
        await expect(breakdown.locator('tbody tr')).toHaveCount(8)
        await expect(breakdown).toContainText('605990.XSHG')
        await expect(breakdown).toContainText('SIM1USDT')
        const total = stress.getByRole('status', { name: '压力损失汇总' })
        await expect(total).toHaveAttribute('data-stress-missing', /^\d+$/)
        const missing = await total.getAttribute('data-stress-missing')
        if (missing !== '0') {
          await expect(total).toContainText('缺数据，暂停合计')
          await expect(total).not.toHaveAttribute('data-stress-loss', /.*/)
        } else {
          await expect(total).toHaveAttribute('data-stress-loss', /^-?\d/)
        }
        await shot(page, 'portfolio-cross-risk')
        const initialUnit = await stress.getAttribute('data-stress-unit')
        await stress.getByRole('combobox', { name: '压力展示币' }).click()
        await page.getByRole('option', { name: 'CNY', exact: true }).click()
        await stress.getByRole('button', { name: '历史风险贡献' }).click()
        await expect(stress.locator('[data-history-basis]')).toHaveAttribute('data-history-basis', 'history')
        await stress.getByText('同币持仓', { exact: true }).click()
        const riskReport = stress.getByRole('table', { name: '历史波动与尾部损失贡献' })
        const riskTotal = stress.getByRole('status', { name: '历史风险汇总' })
        await expect(riskReport).toContainText('605990.XSHG', { timeout: 15000 })
        await expect(riskReport).not.toContainText('SIM1USDT')
        await test.step('L4 P09 逐仓贡献回加至组合波动与尾部损失', async () => {
          await expect(riskTotal).toHaveAttribute('data-history-samples', /^[1-9]\d*$/)
          for (const key of ['data-history-risk', 'data-history-loss']) {
            const sum = await riskReport
              .locator('tbody tr')
              .evaluateAll((rows, name) => rows.reduce((s, row) => s + Number(row.getAttribute(name)), 0), key)
            expect(sum).toBeCloseTo(Number(await riskTotal.getAttribute(key)), 5)
          }
        })
        await shot(page, 'portfolio-history-risk')
        await stress.getByText('恒汇率情景', { exact: true }).click()
        await expect(stress).toContainText('固定当前汇率，仅模拟价格变化')
        await stress.getByRole('button', { name: '历史风险贡献' }).click()
        await stress.getByRole('combobox', { name: '压力展示币' }).click()
        await page.getByRole('option', { name: initialUnit!, exact: true }).click()
        await stress.getByText('按账户', { exact: true }).click()
        await expect(stress).toHaveAttribute('data-stress-by', 'account')
        await expect(total).toHaveAttribute('data-stress-missing', missing!)
        await stress.getByText('按资产', { exact: true }).click()
        await expect(stress).toHaveAttribute('data-stress-by', 'asset')
        await breakdown.getByRole('button').first().click()
        await expect(stress).toHaveAttribute('data-stress-by', 'position')
        await expect(stress.getByRole('button', { name: /返回分组/ })).toBeVisible()
        await stressButton.click()
        await exposure.getByRole('button', { name: '仅显示有缺口的分组' }).click()
        await exposure.getByRole('button', { name: '显示全部分组' }).click()
        await expectCoverage()
        await exposure.getByRole('button', { name: '按策略', exact: true }).click()
        await test.step('L4 R08 同标的分批减仓后，逐笔净额、两条策略腿与账户持仓核平', async () => {
          const trades = market!.fills
            .filter((fill) => fill.instrument_id === '689990.XSHG')
            .sort((a, b) => Number(a.ts_event) - Number(b.ts_event))
          const net = new Map<string, number>()
          const reductions: number[][] = []
          for (const fill of trades) {
            const owner = String(fill.strategy_id)
            const sell = fill.order_side === 'SELL'
            net.set(owner, (net.get(owner) ?? 0) + (sell ? -1 : 1) * Number(fill.last_qty))
            if (sell) reductions.push([net.get('cn-core')!, net.get('cn-growth')!])
          }
          // 挂卖未成的 200 股不冲减持仓。两次成交都只减成长策略，核心策略未动。
          expect(reductions).toEqual([
            [1000, 2400],
            [1000, 2200],
          ])
          expect(attributedShares).toEqual(net)
          const shared = exposure.locator('tr[data-exposure-instrument="689990.XSHG"]')
          let total = 0
          for (const [strategy, qty] of attributedShares) {
            await exposure.getByRole('button', { name: strategy, exact: true }).click()
            const cell = shared.getByRole('cell').nth(3)
            await expect(cell).toHaveText(String(qty))
            total += Number(await cell.innerText())
            await expectCoverage()
          }
          await shot(page, 'cn-strategy-exposure')
          await shared.getByRole('button').click()
          const combined = analysis.locator('tr[data-selected=true][data-asset-instrument="689990.XSHG"]')
          expect(total).toBe(3200)
          await expect(combined.getByRole('cell').nth(2)).toHaveText(String(total))
        })
        await button('跨账户敞口').click()
        await button('按资产类别').click()
        await expect(exposure.locator('tr[data-exposure-key=stocks]').first()).toBeVisible()
        await button('按计价币').click()
        await expect(exposure.locator('tr[data-exposure-key=USDT]').first()).toBeVisible()
        const cny = exposure.locator('tr[data-exposure-key=CNY]').first()
        await cny.getByRole('button').click()
        await expect(exposure.locator('tr[data-source-currency=CNY][data-exposure-instrument]')).toHaveCount(5)
        await expect(exposure.locator('tr[data-source-currency=USDT][data-exposure-instrument]')).toHaveCount(0)
        await button('按品种').click()
        const table = exposure.getByRole('table', { name: '跨账户敞口' })
        const instrument = '605990.XSHG'
        await table.getByRole('button', { name: instrument, exact: true }).click()
        const members = exposure.getByRole('table', { name: '敞口成分' })
        const member = members.locator('tr[data-exposure-instrument="' + instrument + '"]')
        await expect(member).toHaveAttribute('data-exposure-account', accountId!)
        await shot(page, 'cn-across-accounts')
        await member.getByRole('button').click()
        await expect(analysis.locator('tr[data-selected=true][data-asset-instrument]')).toHaveAttribute(
          'data-asset-instrument',
          instrument,
        )
        await expect(analysis.locator('[data-portfolio-account]')).toHaveAttribute('data-portfolio-account', accountId!)
      })
      await button('再平衡台').click()
      await expect(page.getByRole('region', { name: /^再平衡台/ })).toContainText('沪深北均衡')
      await test.step('模拟对账报错费和漏记，按账户定位子单，在母单合并核对', async () => {
        const tick = market!.includeBook()
        await rig.restart(async () => {
          expect(await compareSimFills(rig.dataDir, accountId!)).toEqual(['fee', 'missing'])
        })
        await openApp(page)
        await runCommand(page, '运行中心')
        await center.locator('[data-instance="cn-core"]').click()
        await center.getByRole('button', { name: '执行分析', exact: true }).click()
        await analysis.getByRole('button', { name: /异常订单/ }).click()
        const alarm = analysis.getByRole('button', { name: /上次核对.*2 笔没对上/ })
        const audit = page.getByRole('dialog', { name: '成交核对' })
        await test.step('L4 R01 独立对账单的漏记与费用差', async () => {
          await expect(alarm).toHaveCount(1)
          await expect(alarm).toContainText('手续费少记 2 CNY')
          await alarm.click()

          await expect(audit).toContainText('少记 2 CNY')
          await expect(audit).toContainText('漏记 100')
        })
        await audit.getByRole('button', { name: '关闭', exact: true }).last().click()
        await expect(audit).toHaveCount(0)
        const robots = analysis.getByRole('list', { name: '机器人待处理原因' })
        await expect(robots).toContainText('模拟策略数据中断')
        await expect(robots.getByRole('button', { name: '查看 paused-sim 的监控' })).toBeVisible()
        await expect(analysis.getByRole('table', { name: '异常订单' })).not.toContainText('paused-sim')
        await shot(page, 'robot-reason')
        await button('策略盈亏').click()
        await button('限额与回撤').click()
        const paused = limits.getByRole('row').filter({ hasText: 'paused-sim' })
        for (const value of ['180 / 200 USDT', '90%', '还差 20 USDT']) await expect(paused).toContainText(value)
        await shot(page, 'robot-limits')
        await button('订单追踪').click()
        await analysis.getByRole('combobox', { name: '选择实例' }).click()
        await page.getByRole('option', { name: 'paused-sim', exact: true }).click()
        const empty = analysis.locator('.kc-panel-state')
        await expect(empty).toContainText('该实例暂无订单')
        await expect(empty).toContainText('模拟策略数据中断')
        await expect(analysis.getByRole('table', { name: '父子单进度' })).toHaveCount(0)
        await expect(analysis.getByText('选择订单', { exact: true })).toHaveCount(0)
        await expect(analysis.getByRole('button', { name: /账户上次核对.*2 笔没对上/ })).toBeVisible()
        await shot(page, 'robot-offline')
        await button('查看机器人监控').click()
        await expect(center.locator('[data-instance="paused-sim"]')).toBeVisible()
        await center.locator('[data-instance="book-sim"]').click()
        await center.getByRole('tab', { name: '时间带', exact: true }).click()
        const timeline = center.locator('.kc-tl:visible')
        await timeline.getByRole('button', { name: '1 小时', exact: true }).click()
        await timeline.getByRole('button', { name: '信号验证', exact: true }).click()
        await timeline.getByRole('button', { name: '成本与覆盖' }).click()
        await expect(timeline.getByRole('table', { name: '信号样本与覆盖' })).toBeVisible()
        await timeline.getByRole('button', { name: '成本与覆盖' }).click()
        const outcomes = timeline.getByRole('table', { name: '信号与后续涨跌' })
        await expect(outcomes).toBeVisible({ timeout: 15000 })
        await expect(outcomes.getByRole('row').filter({ hasText: '未下单' })).toHaveCount(12)
        await timeline.getByRole('button', { name: '只看留出段' }).click()
        const held = outcomes.getByRole('row').filter({ hasText: '留出' })
        await expect(held).toHaveCount(3)
        const line = held.first().getByRole('cell')
        const score = Number(await line.nth(2).innerText())
        const start = Number(await line.nth(4).innerText()),
          end = Number(await line.nth(5).innerText())
        await test.step('L4 P08 按信号方向复算留出段收益', async () => {
          expect(start).toBeGreaterThan(0)
          expect(Number.parseFloat(await line.nth(7).innerText())).toBeCloseTo(
            Math.sign(score) * (end / start - 1) * 100,
            1,
          )
        })
        await line.first().getByRole('button').click()
        await expect(timeline.getByRole('button', { name: '回到现在' })).toBeEnabled()
        await shot(page, 'signal-review')
        await timeline.getByRole('button', { name: '信号衰减', exact: true }).click()
        const horizons = timeline.getByRole('table', { name: '留出段信号衰减' })
        await expect(horizons.getByRole('button')).toHaveCount(4)
        const five = horizons.getByRole('button', { name: '5', exact: true })
        await five.click()
        await expect(five).toHaveAttribute('aria-pressed', 'true')
        await expect(horizons).toContainText('重叠剔除')
        await timeline.getByRole('button', { name: '信号验证', exact: true }).click()
        await center.getByRole('button', { name: '执行分析', exact: true }).click()
        await button('订单追踪').click()
        await analysis.getByRole('combobox', { name: '选择实例' }).click()
        await page.getByRole('option', { name: 'book-sim', exact: true }).click()
        await button('BOOK-1').click()
        await expect(detail).toContainText('BOOK-1')
        await expect(detail).toContainText('行情源 · 合格逐笔')
        await expect(detail).toContainText('完整拆分 1/1')
        await expect(stat('order-average')).toContainText('下单时中价（回放）')
        await expect(stat('order-cost')).toContainText('USDT')
        // 明细从历史盘口补到的基准必须同时更新订单行、实例损耗与成交明细。
        const display = async (metric: string) =>
          (await stat(metric).locator('.k-stat-value').innerText()).replaceAll(',', '').trim()
        const total = Number.parseFloat(await display('order-cost'))
        expect(Number.isFinite(total)).toBe(true)
        await expect.poll(() => display('cost')).toBe(total.toFixed(2))
        await detail.getByRole('button', { name: '订单追踪', exact: true }).click()
        const orderTrace = page.getByRole('dialog', { name: /订单追踪/ })
        const costs = orderTrace.getByRole('group', { name: '本单执行损耗' })
        await expect(costs).toContainText('下单时中价（回放）')
        await expect(costs).toContainText('损耗 ' + (await display('order-cost')))
        await page.keyboard.press('Escape')
        await expect(orderTrace).toBeHidden()
        const booked = progress.getByRole('row').filter({ hasText: 'BOOK-1' })
        await test.step('L4 A01 原始成交、订单和实例使用相同到达价', async () => {
          await expect(booked).toContainText('下单时中价（回放）')
          const bps = (await stat('slippage').locator('.k-stat-hint').innerText()).replace(' bp', '')
          expect(Number.isFinite(Number(bps))).toBe(true)
          await expect(booked.getByRole('cell').nth(5)).toContainText(bps)
          await expect(detail.getByRole('table', { name: '成交明细' })).toContainText(tick.id)
        })
        await detail.getByLabel('观察间隔（毫秒）').fill('500')
        await detail.getByRole('button', { name: '读取后续行情' }).click()
        await expect(detail.locator('td[data-markout]')).toContainText('含费实现价差')
        await test.step('L4 A11 按实际量与观察中价复算含费实现价差', async () => {
          const mark = detail.locator('td[data-markout]')
          await expect(mark).toContainText('后续中价变化')
          const numbers = await mark.innerText()
          const mid = Number(numbers.match(/(?:历史盘口中价|成交后中价)\s+([-+\d.e]+)/)?.[1])
          const net = Number(numbers.match(/含费实现价差\s+([-+\d.e]+)/)?.[1])
          const fill = market!.fills.find((f) => f.trade_id === tick.id && f.strategy_id === 'book-sim')!
          expect(net).toBeCloseTo((tick.price - mid) * tick.amount + Number(fill.commission), 4)
        })
        await detail.locator('summary').filter({ hasText: '下单时盘口' }).click()
        const distribution = detail.getByRole('button', { name: '跨规模逐日价差' })
        await distribution.click()
        await expect(detail.getByRole('table', { name: '逐日双边报价分布' })).toContainText('P95')
        const dailySpreads = detail.getByRole('table', { name: '逐日双边报价分布' })
        await expect(dailySpreads.locator('tbody tr')).toHaveCount(3)
        const cashCap = detail.getByLabel('买入资金上限')
        await cashCap.fill('0')
        await expect(dailySpreads.locator('tbody tr').first().locator('td').nth(2)).toHaveText('0/1')
        await cashCap.fill('')
        await distribution.click()
        const depth = detail.getByRole('group', { name: '历史盘口' })
        await expect(depth.getByRole('list', { name: '买', exact: true }).getByRole('listitem')).toHaveCount(5)
        await expect(depth.getByRole('list', { name: '卖', exact: true }).getByRole('listitem')).toHaveCount(5)
        const reference = detail.getByRole('list', { name: '下单时对手盘对照' })
        await expect(reference).toContainText('按已成量，不含费用')
        const order = market!.orders.find((o) => o.client_order_id === 'BOOK-1')!
        const sim = simInstrumentByRef(String(order.instrument_id))!
        const offers = simDepth(sim, Number(order.ts_submitted), 1, 5).asks
        let available = 0,
          value = 0
        for (const { price, amount } of offers) {
          if (price > tick.price || available >= tick.amount) break
          const take = Math.min(amount, tick.amount - available)
          available += take
          value += take * price
        }
        await test.step('L4 A12 资金上限与逐档成交金额核对', async () => {
          await expect(stat('depth-covered')).toContainText('卖盘覆盖 / 已成量')
          if (available < tick.amount) {
            await expect(stat('depth-covered')).toContainText(/超出限价|深度不足/)
            expect(await display('depth-average')).toBe('—')
            expect(await display('depth-difference')).toBe('—')
          } else {
            expect(Number(await display('depth-average'))).toBeCloseTo(value / tick.amount, 4)
            expect(Number.parseFloat(await display('depth-difference'))).toBeCloseTo(
              tick.price * tick.amount - value,
              4,
            )
            await expect(stat('depth-difference')).toContainText('USDT')
          }
        })
        await shot(page, 'sim-order-depth')
        const moments = detail.locator('[aria-label="盘口时点"]')
        await moments.getByText('首笔成交', { exact: true }).click()
        const observedBook = simDepth(sim, tick.time, 1, 5)
        const changes = detail.getByRole('list', { name: '与提交时盘口对照' })
        await expect(changes).toBeVisible()
        await expect(reference).toHaveCount(0)
        await expect(distribution).toHaveCount(0)
        const bid = observedBook.bids[0].price
        const ask = observedBook.asks[0].price
        expect(Number(await display('event-mid'))).toBeCloseTo((ask + bid) / 2, 4)
        expect(Number(await display('event-spread'))).toBeCloseTo(ask - bid, 4)
        expect(Number(await display('event-depth'))).toBeCloseTo(
          observedBook.asks.reduce((sum, level) => sum + level.amount, 0),
          4,
        )
        await shot(page, 'sim-fill-depth')
        const cursor = detail.getByRole('slider', { name: '距提交毫秒' })
        await cursor.press('ArrowLeft')
        await expect(cursor).toHaveAttribute('aria-valuenow', String(tick.time - Number(order.ts_submitted) - 1))
        const between = simDepth(sim, tick.time - 1, 1, 5)
        await expect
          .poll(async () => Number(await display('event-mid')))
          .toBeCloseTo((between.asks[0].price + between.bids[0].price) / 2, 4)
        await expect(detail.locator('summary').filter({ hasText: '区间回放' })).toBeVisible()
        await moments.getByText('提交', { exact: true }).click()
        await expect(reference).toBeVisible()
        await button('BOOK-2').click()
        await expect(detail).toContainText('上次回报后，市场成交均超出限价')
        const stamp = detail.locator('time[datetime]').first()
        const observed = Date.parse((await stamp.getAttribute('datetime'))!)
        await expect
          .poll(async () => Date.parse((await stamp.getAttribute('datetime'))!), { timeout: 14000 })
          .toBeGreaterThan(observed)
        await expect(detail).not.toContainText('VWAP ')
        await shot(page, 'unfilled-market')
        await button('BOOK-1').click()
        await expect(detail).toContainText('完整拆分 1/1')
        await expect(stamp).toHaveCount(0)
        await analysis.getByRole('button', { name: /异常订单/ }).click()
        const accountCheck = analysis.getByRole('region', { name: '账户成交核对' })
        await expect(accountCheck.getByRole('button', { name: '看差异' })).toBeVisible()
        await accountCheck.getByRole('combobox', { name: '定位差异订单' }).click()
        await page.getByRole('option', { name: /cn-core · CN-16-2 · 605990/ }).click()
        const differences = analysis.getByRole('table', { name: '当前订单差异' })
        await expect(differences.locator('tbody tr')).toHaveCount(1)
        for (const text of ['CN-16-2', '手续费', '5 CNY', '7 CNY', '少记 2 CNY'])
          await expect(differences).toContainText(text)
        await analysis.getByRole('button', { name: '母单 CN-16', exact: true }).click()
        await expect(differences.locator('tbody tr')).toHaveCount(2)
        await expect(differences).toContainText('CN-16-1')
        await expect(differences).toContainText('漏记 100')
        await shot(page, 'cn-two-differences')
        await differences.getByRole('button', { name: '追踪 CN-16-2' }).click()
        const traced = page.getByRole('dialog', { name: /订单追踪/ })
        await expect(traced).toContainText('605990')
        await expect(traced).toContainText('CN-16-2')
        await expect(traced).toContainText('母子关系来自引擎')
        await expect(traced).toContainText('策略版本未报')
        await expect(traced).toContainText('cn-core')
        await expect(traced.locator('[data-stage="fill"]')).toContainText('成交号')
        const feeCost = traced.getByRole('group', { name: '本单执行损耗' })
        await expect(feeCost).toContainText('成交前价')
        await expect(feeCost).toContainText('损耗 15 CNY')
        await expect(feeCost).toContainText('不含等待成本')
        await expect(traced.locator('[data-stage="intent"]')).toContainText('未记录到达价')
        const tree = traced.getByRole('table', { name: '父单与子单' })
        await expect(tree.getByRole('button')).toHaveCount(3)
        await tree.getByRole('button', { name: /CN-16-1/ }).click()
        await expect(traced.getByTestId('order-trace-head')).toContainText('CN-16-1')
        await expect(traced.locator('[data-stage="fill"]')).toContainText('500 @')
        await expect(feeCost).toContainText('损耗 10 CNY')
        await shot(page, 'cn-trace-sibling')
        await tree.getByRole('button', { name: /CN-16$/ }).click()
        await expect(feeCost).toContainText('手续费 10 CNY')
        await expect(feeCost).toContainText('损耗 25 CNY')
        await page.keyboard.press('Escape')
        await expect(traced).toBeHidden()
      })
      await test.step('账户全部委托直接展开引擎母单，子单可追踪到原始成交', async () => {
        await runCommand(page, '订单')
        await page.getByRole('tab', { name: /^全部委托/ }).click()
        const orders = page.getByRole('treegrid', { name: /^订单表/ })
        await expect(orders).toBeVisible()
        const expand = orders.getByRole('button', { name: /展开 605990 的 2 笔子单/ })
        // 订单表是虚拟列表，滚到母单进入可见行。
        await expect
          .poll(
            async () => {
              if (await expand.count()) return true
              await orders.evaluate((grid) => {
                const scroll = grid.closest('.kc-dt-scroll') ?? grid.querySelector('.kc-dt-scroll')
                if (scroll) scroll.scrollTop += Math.floor(scroll.clientHeight * 0.8)
              })
              return false
            },
            { intervals: [100], timeout: 9000 },
          )
          .toBe(true)
        const parent = orders
          .getByRole('row')
          .filter({ has: page.locator('[data-scope="parent"]') })
          .filter({ hasText: '605990' })
        await expect(parent).toContainText('1,500 / 1,500 股')
        await expect(parent).toContainText('余 0 股')
        await expand.click()
        const children = orders
          .getByRole('row')
          .filter({ has: page.locator('[data-scope="child"]') })
          .filter({ hasText: '605990' })
        await expect(children).toHaveCount(2)
        await expect(children.filter({ hasText: '1,000 / 1,000 股' })).toHaveCount(1)
        const child = children.filter({ hasText: '500 / 500 股' })
        await child.scrollIntoViewIfNeeded()
        await shot(page, 'cn-account-children')
        await child.getByRole('button', { name: /查看 605990 的成交进度/ }).click()
        const dialog = page.getByRole('dialog', { name: /订单追踪/ })
        await expect(dialog.getByTestId('order-trace-head')).toContainText('CN-16-1')
        await expect(dialog.getByRole('group', { name: '本单执行损耗' })).toContainText('损耗 10 CNY')
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        // 委托相隔 1 秒，在同一根 5 分钟柱上。先从第二张单定位，再点箭头，不能回到第一张。
        const locate = children.filter({ hasText: '1,000 / 1,000 股' }).getByText('605990', { exact: true }).first()
        await locate.click()
        if (!(await chart(page).isVisible()))
          await page
            .getByRole('tab', { name: /605990/ })
            .first()
            .click()
        await chart(page).getByText('5m', { exact: true }).first().click()
        await locate.click()
        const fillTime = Number(market!.orders.find((o) => o.client_order_id === 'CN-16-2')!.ts_last)
        const arrow = () =>
          page.evaluate((at) => {
            const charts = (globalThis as unknown as { katanaCharts: Map<string, ChartApi> }).katanaCharts
            const interval = 300_000
            for (const api of charts.values()) {
              if (api.options().intervalMs !== interval) continue
              const rect = api.element.getBoundingClientRect()
              const x = api.timeToCoordinate(Math.floor(at / interval) * interval)
              if (x == null || x < 0 || x >= rect.width) continue
              for (let y = 0; y < rect.height; y += 2) {
                const hit = api.hitAt(x, y)
                if (!hit?.startsWith('fill:') || api.fillMarkerIds(hit.slice(5)).length !== 2) continue
                if (api.hitAt(x, y + 4) === hit) return { x: rect.left + x, y: rect.top + y + 2 }
              }
            }
            return null
          }, fillTime)
        // 回图时价格轴逐帧缩放，首个命中位置在实际点击时可能已经移出箭头。
        let previous: Awaited<ReturnType<typeof arrow>> = null
        await expect
          .poll(
            async () => {
              const point = await arrow()
              const stable = point && previous?.x === point.x && previous.y === point.y
              previous = point
              if (point) await page.mouse.move(point.x, point.y)
              return stable
            },
            { intervals: [120], timeout: 15000 },
          )
          .toBe(true)
        await page.mouse.down()
        await page.mouse.up()
        const head = dialog.getByTestId('order-trace-head')
        const loss = dialog.getByRole('group', { name: '本单执行损耗' })
        await expect(head).toContainText('CN-16-2')
        await expect(loss).toContainText('损耗 15 CNY')
        await shot(page, 'cn-merged-fill')
        const switchOrder = dialog.getByRole('combobox', { name: '切换标记中的委托' })
        await switchOrder.click()
        await page.getByRole('option', { name: /CN-16-1/ }).click()
        await expect(head).toContainText('CN-16-1')
        await expect(loss).toContainText('损耗 10 CNY')
        await switchOrder.click()
        await page.getByRole('option', { name: /CN-16-2/ }).click()
        await expect(head).toContainText('CN-16-2')
        await expect(loss).toContainText('损耗 15 CNY')
      })
    },
  )

  test(
    '跨账户复用同号委托时，隔离逐笔存档与毫秒盘口',
    { tag: ['@feature:历史逐笔与盘口回查'] },
    async ({ page, rig, market, engine }) => {
      test.setTimeout(90_000)
      const fixture = market!
      const at = Date.now()
      const archive = 'SIM1USDT-PERP.SIM'
      const ticks = fixture.tape.get(archive)!
      const tick = fixture.includeBook()
      const book = fixture.instances.find((s) => s.id === 'book-sim')!
      const first = fixture.orders.find((o) => o.client_order_id === 'BOOK-1')!
      const fill = fixture.fills.find((f) => f.trade_id === tick.id)!
      const instrument = simInstrumentByRef(String(first.instrument_id))!
      // 复用交易所样本，每毫秒一笔，断开两次写入之间的成交号。首尾在闭区间两端各保留一笔。
      const start = at - 200_000,
        end = start + 100_007
      const rows = Array.from({ length: end - start + 3 }, (_, i): TradeRow => ({
        ...ticks[i % ticks.length],
        id: 8_000_000 + i,
        time: start - 1 + i,
      }))
      const missing = 32_010
      const limit = String(Math.max(...ticks.map((r) => r.price)) / 1e9)
      const series = {
        ...first,
        instrument_id: archive,
        client_order_id: 'ARCH-1',
        venue_order_id: 'V-ARCH-1',
        order_status: 'CANCELED',
        quantity: '1',
        filled_qty: '0',
        avg_px: null,
        price: limit,
        ts_submitted: start,
        ts_accepted: start + 16,
        ts_last: end,
      }
      fixture.instances.splice(0, fixture.instances.length, {
        ...book,
        account: 'T07-A',
        symbols: [instrument.ref, archive],
      })
      fixture.orders.splice(0, fixture.orders.length, first, series)
      fixture.fills.splice(0, fixture.fills.length, fill)
      fixture.positions.splice(
        0,
        fixture.positions.length,
        ...fixture.positions.filter((p) => p.strategy_id === book.id),
      )
      fixture.push(engine)
      await rig.restart(async () => {
        await connectMarkets(rig.dataDir)
        await writeFile(
          join(rig.dataDir, 'trade-archive.json'),
          JSON.stringify({ enabled: true, instruments: [ARCHIVED] }),
        )
        const store = await openWarehouse({ dir: join(rig.dataDir, 'warehouse') })
        try {
          for (const batch of [rows.slice(0, missing), rows.slice(missing + 1)])
            await store.trades.append({ instrument: archive, source: 'sim', decimals: 4, rows: batch })
        } finally {
          await store.close()
        }
      })
      const requests: Array<[number, number, number]> = []
      page.on('response', (response) => {
        if (!response.url().endsWith('/data-status/trades/window') || response.request().method() !== 'POST') return
        const req = response.request().postDataJSON()
        if (req.instrument === archive) requests.push([req.start, req.end, response.status()])
      })
      await page.setViewportSize({ width: 1600, height: 1000 })
      await openApp(page)
      await runCommand(page, '运行中心')
      const center = page.getByRole('region', { name: /^运行中心/ })
      await page
        .getByRole('tab', { name: /^运行中心/ })
        .first()
        .dblclick()
      await center.locator('[data-instance="book-sim"]').click()
      await center.getByRole('button', { name: '执行分析', exact: true }).click()
      const analysis = center.locator('.kc-analytics')
      const button = (name: string) => analysis.getByRole('button', { name, exact: true })
      await button('订单追踪').click()
      const detail = analysis.locator('.kc-exec-detail')
      await test.step('L4 T07 十万笔上限触发分窗续读，断档保留原始逐笔并禁止发布基准', async () => {
        await button('ARCH-1').click()
        await expect(detail).toContainText('本机存档 · 合格逐笔 100007 · 限价外 0', { timeout: 30000 })
        const middle = start + Math.floor((end - start) / 2)
        expect(requests).toEqual(
          expect.arrayContaining([
            [start, end, 413],
            [start, middle, 200],
            [middle + 1, end, 200],
          ]),
        )
        await expect(detail).toContainText('覆盖未核实，仅显示已记录逐笔')
        await expect(detail).not.toContainText('VWAP ')
        await expect(detail.locator('.kc-exec-snapshot')).toHaveCount(0)
        const tape = detail.locator('summary').filter({ hasText: '市场逐笔' })
        await expect(tape).toContainText('100007')
        await tape.click()
        await expect(detail.getByRole('table', { name: '市场逐笔' }).locator('tbody tr').first()).toContainText(
          String(rows[1].id),
        )
      })
      const snapshot = detail.locator('.kc-exec-snapshot')
      const cursor = detail.getByRole('slider', { name: '距提交毫秒' })
      await test.step('L4 T07 同源毫秒滑动按原始五档重算，切换同品种同委托号的另一个账户清除游标与成交', async () => {
        await button('BOOK-1').click()
        await expect(snapshot).toHaveAttribute('data-book-account', 'T07-A')
        await snapshot.locator('summary').click()
        await detail.locator('[aria-label="盘口时点"]').getByText('首笔成交', { exact: true }).click()
        const source = await snapshot.getAttribute('data-book-source')
        expect(source).toBeTruthy()
        for (let i = 0; i < 7; i++) await cursor.press('ArrowLeft')
        const target = tick.time - 7
        await expect(snapshot).toHaveAttribute('data-book-time', String(target))
        await expect(snapshot).toHaveAttribute('data-book-source', source!)
        const expected = simDepth(instrument, target, 1, 5)
        const value = async (key: string) =>
          Number((await snapshot.locator('[data-stat="' + key + '"] .k-stat-value').innerText()).replaceAll(',', ''))
        expect(await value('event-mid')).toBeCloseTo((expected.asks[0].price + expected.bids[0].price) / 2, 4)
        expect(await value('event-depth')).toBeCloseTo(
          expected.asks.reduce((sum, level) => sum + level.amount, 0),
          4,
        )
        const other = strategyMarkets(at - 90_000)
        const alt = other.includeBook()
        const second = other.orders.find((o) => o.client_order_id === 'BOOK-1')!
        fixture.instances[0] = { ...book, account: 'T07-B' }
        fixture.orders.splice(0, fixture.orders.length, second)
        fixture.fills.splice(
          0,
          fixture.fills.length,
          other.fills.find((f) => f.trade_id === alt.id)!,
        )
        fixture.positions.splice(
          0,
          fixture.positions.length,
          ...other.positions.filter((p) => p.strategy_id === book.id),
        )
        fixture.push(engine)
        // 同名实例换账户后，旧选择必须失效。重新选中才读取新账户的同号单。
        await expect(snapshot).toHaveCount(0, { timeout: 15000 })
        await expect(detail).toHaveCount(0)
        await analysis.getByRole('combobox', { name: '选择实例' }).click()
        await page.getByRole('option', { name: 'book-sim', exact: true }).click()
        await button('BOOK-1').click()
        await expect(snapshot).toHaveAttribute('data-book-account', 'T07-B', { timeout: 15000 })
        await expect(snapshot).toHaveAttribute('data-book-time', String(second.ts_submitted))
        await expect(snapshot.locator('summary')).toContainText('下单时盘口')
        await expect(detail.getByRole('table', { name: '成交明细' })).toContainText(alt.id)
        await expect(detail).not.toContainText(tick.id)
        await expect(detail.locator('[data-stat="event-mid"]')).toHaveCount(0)
      })
    },
  )
})
