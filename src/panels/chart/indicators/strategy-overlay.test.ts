// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, ChartMouseEvent, ChartPrimitive, PrimitiveScope } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { BacktestFill, BacktestTrade } from '../../../connections/sources/research'
import { analyze } from '../../backtest/analysis-model'
import { pruneStrategyRuns, publishStrategyRun, strategyRun, type StrategyRun } from '../../kit/order/strategy-runs'
import { drawHoldingStrip } from './holding-strip'
import { protectionRails, showProtection } from './protection-rails'
import { ribbonOutput } from './ma-ribbon'
import {
  intervalCadence,
  publishWaiting,
  strategyMarkers,
  strategyTradeLinks,
  strategyTradeSelection,
  settledUntil,
  tradesUntil,
} from './strategy-overlay'

describe('图表周期的粗细', () => {
  it('多日线不拿每根收益当日收益，策略和买入持有都不年化', () => {
    const equity = [100, 101, 99, 103]
    const run = {
      times: equity.map((_, index) => index * 3 * 86400000),
      initialCapital: 100,
      prices: { firstOpen: 100, closes: equity },
      calendar: 'always' as const,
      cadence: intervalCadence('D3'),
    }
    const analysis = analyze(run, { equity }, 2)
    for (const reading of [analysis.strategy, analysis.buyHold?.reading]) {
      expect(reading).toMatchObject({ annualReturn: null, sharpe: null, sortino: null })
      expect(reading?.totalReturn).toBeCloseTo(0.03)
    }
    expect(intervalCadence('D2')).toBe('coarse')
  })
  it('周、月（含年）是 coarse，日线是 daily，分钟小时与非时间柱按日内', () => {
    expect(intervalCadence('W')).toBe('coarse')
    expect(intervalCadence('MN')).toBe('coarse')
    expect(intervalCadence('Y')).toBe('coarse')
    expect(intervalCadence('D')).toBe('daily')
    expect(intervalCadence('M1')).toBe('intraday')
    expect(intervalCadence('H4')).toBe('intraday')
    expect(intervalCadence(null)).toBe('intraday')
  })
})

const closed: BacktestTrade = {
  id: 0,
  side: 'short',
  signal: 0,
  exitSignal: null,
  entryBar: 0,
  entryTime: 10,
  entryPrice: 100,
  exitBar: 1,
  exitTime: 20,
  exitPrice: 101,
  quantity: 1,
  commission: 0,
  pnl: -1,
  maxRunup: 0,
  maxDrawdown: 1,
  open: false,
}

function result(layerId: string, trades = [closed]): StrategyRun {
  return {
    chartId: 'c',
    layerId,
    key: `c:${layerId}`,
    origin: 'script',
    calendar: 'always',
    symbol: 'A',
    title: layerId,
    signals: [],
    initialCapital: 1000,
    times: [10, 20],
    status: { kind: 'done', result: { trades, fills: [], equity: [], skipped: [] } },
  }
}

describe('K 线还没到', () => {
  it('只换了区间或成本：旧报告留着，标成在重算', () => {
    const run = {
      ...result('waiting'),
      span: { slot: 'A|M1', from: 0, to: 9, days: null, capped: false, chart: false },
    }
    publishStrategyRun(run)
    publishWaiting([run], 'A|M1', null)
    expect(strategyRun(run.key)).toMatchObject({ updating: true, status: run.status })
    publishWaiting([run], 'A|M5', null)
    expect(strategyRun(run.key)?.status).toEqual({ kind: 'running' })
    pruneStrategyRuns(run.chartId, 'script', new Set())
  })
})

describe('回测成交标记', () => {
  const colors = { up: 'green', down: 'red' }
  const entry: BacktestFill = {
    bar: 0,
    time: 10,
    trade: 0,
    side: 'sell',
    role: 'entry',
    qty: 1,
    price: 100,
    commission: 0,
  }
  const exit: BacktestFill = { ...entry, bar: 1, time: 20, side: 'buy', role: 'exit', price: 101 }

  it.each([
    ['arrow', 'arrowUp', 'arrowDown'],
    ['bubble', 'circle', 'circle'],
    ['badge', 'square', 'square'],
  ] as const)('%s 保留空心、开下平上和原成交方向', (style, entryShape, exitShape) => {
    const marks = strategyMarkers('s', [entry, exit], [closed], colors, undefined, style)
    expect(marks).toMatchObject([
      {
        shape: entryShape,
        hollow: true,
        position: 'belowBar',
        color: 'green',
        tooltip: expect.stringContaining('开空'),
      },
      { shape: exitShape, hollow: true, position: 'aboveBar', color: 'red', tooltip: expect.stringContaining('平空') },
    ])
  })

  it('150 笔逐笔显示，151 笔按柱分开平计成交数，未平仍逐笔显示', () => {
    const trades = Array.from({ length: 152 }, (_, id) => ({
      ...closed,
      id,
      entryBar: id * 2,
      entryTime: id * 20 + 10,
      exitBar: id * 2 + 1,
      exitTime: id * 20 + 20,
    }))
    const fills = trades.flatMap(({ id, entryBar, entryTime, exitBar, exitTime }) => [
      { ...entry, trade: id, bar: entryBar, time: entryTime },
      { ...exit, trade: id, bar: exitBar, time: exitTime },
    ])
    // 第一笔分两次开仓，最后一笔还没有平仓。
    fills[0]!.qty = 0.5
    fills.splice(1, 0, { ...entry, qty: 0.5 })
    const open = { ...trades[151]!, open: true, exitTime: null, exitPrice: null, exitBar: null, pnl: 8 }
    fills.pop()
    const visible = [...trades.slice(0, 151), open]
    const at150 = strategyMarkers('s', fills, visible, colors, 3000)
    expect(at150).toHaveLength(301)
    expect(at150.every((mark) => mark.text === undefined && mark.time <= 3000)).toBe(true)

    const marks = strategyMarkers('s', fills, visible, colors, undefined, 'bubble')
    const blocks = marks.filter((mark) => mark.text !== undefined)
    expect(blocks.length).toBeLessThanOrEqual(150)
    expect(blocks.every((mark) => mark.shape === 'square' && mark.compact === undefined)).toBe(true)
    const total = (position: string) =>
      blocks.filter((mark) => mark.position === position).reduce((sum, mark) => sum + Number(mark.text), 0)
    expect(total('belowBar')).toBe(152)
    expect(total('aboveBar')).toBe(151)
    expect(marks.filter((mark) => mark.text === undefined)).toMatchObject([
      { id: 'strategy:s:303', time: 3030, shape: 'circle', tooltip: expect.stringContaining('+8') },
    ])
  })

  it('回放未到平仓时不显示最终盈亏，未来交易不参与分段', () => {
    const marks = strategyMarkers('s', [entry, exit], [{ ...closed, pnl: 12345 }], colors, 10)
    expect(marks).toHaveLength(1)
    expect(marks[0]!.tooltip).not.toContain('12345')
    const trades = Array.from({ length: 151 }, (_, id) => ({ ...closed, id }))
    const fills = trades.flatMap(({ id }) => [
      { ...entry, trade: id },
      { ...exit, trade: id },
    ])
    const future = { ...closed, id: 152, entryBar: 20000, exitBar: 20001, entryTime: 200010, exitTime: 200020 }
    const current = strategyMarkers('s', fills, trades, colors, 20)
    expect(current).toMatchObject([
      { position: 'belowBar', text: '151', tooltip: expect.stringContaining('151') },
      { position: 'aboveBar', text: '151', tooltip: expect.stringContaining('151') },
    ])
    const later = { ...closed, id: 151, entryBar: 100, exitBar: 101, entryTime: 1010, exitTime: 1020 }
    const all = [...trades, later]
    fills.push({ ...entry, trade: 151, bar: 100, time: 1010 }, { ...exit, trade: 151, bar: 101, time: 1020 })
    const at1020 = strategyMarkers('s', fills, all, colors, 1020)
    expect(at1020).toHaveLength(4)
    expect(strategyMarkers('s', fills, [...all, future], colors, 1020)).toEqual(at1020)
  })
})

describe('策略交易视图', () => {
  it('同图层修改参数后即使成交编号和时间相同也不能回放旧报告', () => {
    const run = { ...result('momentum'), configKey: 'new' }
    const focus = { workspaceId: 'w', chartId: 'c', symbol: 'A', runKey: run.key, trade: closed, replay: true }
    expect(strategyTradeSelection([run], 'c', 'A', { ...focus, configKey: 'old' })?.selected).toBeNull()
    expect(strategyTradeSelection([run], 'c', 'A', { ...focus, configKey: 'new' })?.selected).toBe(0)
  })

  it('每笔成交各有一个箭头，做空、同柱分批和未平仓都按开平定位', () => {
    const fill = {
      bar: 0,
      time: 10,
      side: 'sell' as const,
      qty: 1,
      price: 100,
      commission: 0,
      trade: 0,
      role: 'entry' as const,
    }
    const fills = [
      fill,
      { ...fill, qty: 2, price: 101 },
      { ...fill, bar: 1, time: 20, role: 'exit' as const, side: 'buy' as const, qty: 3 },
      { ...fill, trade: 1, time: 20, side: 'buy' as const },
    ]
    const marks = strategyMarkers('s', fills, [closed, { ...closed, id: 1, side: 'long', open: true, pnl: 3 }], {
      up: 'green',
      down: 'red',
    })
    expect(marks.map(({ time, id }) => [time, id])).toEqual(fills.map(({ time }, i) => [time, `strategy:s:${i}`]))
    expect(marks.map(({ shape, position, text }) => [shape, position, text])).toEqual([
      ['arrowUp', 'belowBar', undefined],
      ['arrowUp', 'belowBar', undefined],
      ['arrowDown', 'aboveBar', undefined],
      ['arrowUp', 'belowBar', undefined],
    ])
    expect(marks[1].tooltip).toContain('2 @ 101')
    expect(marks[2].tooltip).toContain('-1')
    expect(marks[3].tooltip).toContain('+3')
  })

  it('只看本图本品种已完成的交易，默认跟最近的报告，点选后按策略和开仓时刻核对', () => {
    const script = result('s')
    const pine: StrategyRun = { ...result('p'), origin: 'pine' }
    const runs = [
      script,
      pine,
      result('empty', []),
      { ...result('wrong'), symbol: 'B' },
      { ...result('other'), chartId: 'd' },
    ]
    const focus = { workspaceId: 'ws', chartId: 'c', symbol: 'A', runKey: script.key, trade: closed, replay: false }
    expect(strategyTradeSelection([], 'c', 'A', null)).toBeNull()
    expect(strategyTradeSelection(runs, 'c', 'A', null)).toMatchObject({ run: pine, selected: null })
    expect(strategyTradeSelection(runs, 'c', 'A', focus)).toMatchObject({ run: script, selected: 0 })
    const stale = { ...focus, trade: { ...closed, entryTime: 1 } }
    expect(strategyTradeSelection(runs, 'c', 'A', stale)?.selected).toBeNull()
    expect(strategyTradeSelection(runs, 'c', 'A', { ...focus, symbol: 'B' })?.selected).toBeNull()
  })

  it('选中仅聚焦该笔，清空选择后不留下连线', () => {
    const trades = [closed, { ...closed, id: 1, entryTime: 12, side: 'long' as const, pnl: 1 }]
    expect(strategyTradeLinks(trades, null)).toEqual([])
    expect(strategyTradeLinks(trades, 1)).toMatchObject([{ fromTime: 12, toTime: 20, profit: true }])
  })

  it('向前补历史后按时间重定位持仓带，点击命中选中该笔，切换时卸下图层和监听', () => {
    const detach = vi.fn()
    const unsubscribe = vi.fn()
    const attachPrimitive = vi.fn((_layer: ChartPrimitive) => detach)
    const subscribeClick = vi.fn((_listener: (event: ChartMouseEvent) => void) => unsubscribe)
    const api = { attachPrimitive, subscribeClick } as unknown as ChartApi
    const pick = vi.fn()
    const open = { ...closed, entryBar: -1, entryTime: 21, exitTime: null, exitPrice: null, exitBar: null, open: true }
    const stop = drawHoldingStrip(api, [closed, open], 0, pick)
    const layer = attachPrimitive.mock.calls[0][0]
    const strokeRect = vi.fn()
    layer.draw?.({
      bars: [{ time: 0 }, { time: 10 }, { time: 20 }],
      ctx: { save: vi.fn(), scale: vi.fn(), fillRect: vi.fn(), strokeRect, restore: vi.fn() },
      dpr: 2,
      width: 100,
      height: 50,
      barSpacing: 20,
      options: { colors: {} },
      x: (index: number) => index * 20,
    } as unknown as PrimitiveScope)
    expect(strokeRect).toHaveBeenCalledOnce()
    expect(layer.hitTest?.(10, 45)).toBeNull()
    const hit = layer.hitTest?.(30, 45)
    expect(hit?.cursor).toBe('pointer')
    subscribeClick.mock.calls[0][0]({ hovered: hit?.id } as ChartMouseEvent)
    expect(pick).toHaveBeenCalledWith(0)
    const latest = layer.hitTest?.(45, 45)
    subscribeClick.mock.calls[0][0]({ hovered: latest?.id } as ChartMouseEvent)
    expect(pick).toHaveBeenLastCalledWith(1)
    stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(detach).toHaveBeenCalledOnce()
  })
})

describe('回放时图只走到一半', () => {
  it('后面的成交不画：标记和连线都截到图上最后一根', () => {
    const fills = [10, 20, 30].map((time) => ({
      bar: 0,
      time,
      trade: 0,
      role: 'entry' as const,
      side: 'buy' as const,
      qty: 1,
      price: 100,
      commission: 0,
    }))
    expect(strategyMarkers('s', fills, [closed], { up: 'green', down: 'red' }, 20).map((item) => item.time)).toEqual([
      10, 20,
    ])
    expect(strategyTradeLinks([closed], 0, closed.exitTime! - 1)).toEqual([])
    expect(strategyTradeLinks([closed], 0, closed.exitTime!)).toHaveLength(1)
  })

  it('回放在平仓前只显示当时的浮动盈亏，走到了才有平仓价', () => {
    const long: BacktestTrade = {
      ...closed,
      side: 'long',
      entryTime: 1,
      exitTime: 4,
      exitBar: 3,
      exitPrice: 120,
      quantity: 2,
      commission: 0.5,
      pnl: 39.5,
    }
    const fill = { bar: 0, qty: 2, trade: 0, commission: 0.2 }
    const done = {
      trades: [long],
      equity: [],
      skipped: [],
      fills: [
        { ...fill, time: 1, side: 'buy' as const, price: 100, role: 'entry' as const },
        { ...fill, time: 4, side: 'sell' as const, price: 120, role: 'exit' as const, commission: 0.3 },
      ],
      funding: {
        kind: 'ok' as const,
        charges: [
          { bar: 1, trade: 0, amount: -0.1 },
          { bar: 3, trade: 0, amount: -7 },
        ],
      },
    }
    const bar = (time: number, price: number) => ({ time, price })
    const at = (time: number, price: number) => tradesUntil(done, [1, 2, 3, 4], bar(time, price))
    // 2 × (103 − 100) − 进场手续费 0.2 − 走到这时付过的资金费 0.1。
    expect(at(2, 103)[0]).toMatchObject({ open: true, exitTime: null, exitPrice: null, exitBar: null })
    expect(at(2, 103)[0]!.pnl).toBeCloseTo(5.7)
    expect(at(4, 120)).toEqual([long])
    const short = tradesUntil({ ...done, trades: [{ ...long, side: 'short' }] }, [1, 2, 3, 4], bar(2, 103))
    expect(short[0]!.pnl).toBeCloseTo(-6.3)
    // 最后一根还在走（回放此刻还在这根里）：这根里的平仓、分批成交都不算，走完才算。
    const run = (openNow: number) => tradesUntil(done, [1, 2, 3, 4], bar(settledUntil(4, openNow), 120))[0]!
    expect(run(4)).toMatchObject({ open: true, exitTime: null, exitPrice: null })
    expect(run(5)).toEqual(long)
    // 后面才加的仓不算进来：数量、均价都是当时的。
    const added = {
      ...done,
      trades: [{ ...long, quantity: 12, entryPrice: 101.67 }],
      fills: [
        { ...done.fills[0]!, qty: 10, commission: 0 },
        { ...done.fills[0]!, qty: 2, price: 110, time: 3 },
      ],
      funding: undefined,
    }
    expect(tradesUntil(added, [1, 2, 3, 4], bar(1, 100))[0]).toMatchObject({ quantity: 10, entryPrice: 100, pnl: 0 })
    // 平时不在回放，原样给。
    expect(tradesUntil(done, [1, 2, 3, 4], null)).toBe(done.trades)
  })
})

it('保护轨限于实际持仓，跳空用触发价，未触发、未平仓和没有价格的不画', () => {
  const stop = { ...closed, exitReason: 'stop-loss' as const, exitTrigger: 103, exitIntended: 104 }
  expect(protectionRails([stop], { up: 'green', down: 'red' }, 19, 0)).toEqual([])
  expect(
    protectionRails(
      [
        stop,
        { ...stop, exitReason: 'take-profit', exitTrigger: 97 },
        { ...stop, exitTrigger: null },
        { ...stop, open: true },
        closed,
      ],
      { up: 'green', down: 'red' },
      Infinity,
      1,
    ),
  ).toEqual([
    { from: 10, to: 20, price: 103, color: 'red', selected: false },
    { from: 10, to: 20, price: 97, color: 'green', selected: true },
  ])
})

it('缩小和短持仓隐藏保护线，选中时不受缩放限制', () => {
  expect(showProtection(2.9, 100, false)).toBe(false)
  expect(showProtection(8, 19, false)).toBe(false)
  expect(showProtection(3, 20, false)).toBe(true)
  expect(showProtection(0.2, 0, true)).toBe(true)
})

it('均线反向时换带色，交点随两线位置变化，断线不产生交点', () => {
  const plot = { title: '', color: '#ffffff', kind: 'line' as const }
  const output = ribbonOutput(
    {
      plots: [
        { ...plot, key: 'fast', values: [4, 8, 6, null, 9] },
        { ...plot, key: 'slow', values: [5, 7, 8, 8, 8] },
      ],
      bands: [],
      levels: [],
      levelBands: [],
    },
    '#ffffff',
    '#00ff00',
    '#ff0000',
  )
  expect(output.marks?.dots).toMatchObject([
    { index: 1, price: 6, color: '#00ff00' },
    { index: 2, price: expect.closeTo(7 + 1 / 3), color: '#ff0000' },
  ])
  expect(output.anchors?.map((item) => item.values)).toEqual([
    [5, 8, 8, null, 9],
    [4, 7, 6, null, 8],
  ])
})
