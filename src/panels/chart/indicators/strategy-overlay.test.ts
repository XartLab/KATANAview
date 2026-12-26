// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, ChartMouseEvent, ChartPrimitive, PrimitiveScope, SeriesMarker } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { BacktestTrade } from '../../../connections/sources/research'
import { pruneStrategyRuns, publishStrategyRun, strategyRun, type StrategyRun } from '../../kit/order/strategy-runs'
import { drawHoldingStrip } from './holding-strip'
import {
  intervalCadence,
  publishWaiting,
  setStrategyMarkers,
  showStrategyMarkers,
  strategyTradeLinks,
  strategyTradeSelection,
  tradesUntil,
} from './strategy-overlay'

describe('图表周期的粗细', () => {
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

describe('策略交易视图', () => {
  it('同图层修改参数后即使成交编号和时间相同也不能回放旧报告', () => {
    const run = { ...result('momentum'), configKey: 'new' }
    const focus = { workspaceId: 'w', chartId: 'c', symbol: 'A', runKey: run.key, trade: closed, replay: true }
    expect(strategyTradeSelection([run], 'c', 'A', { ...focus, configKey: 'old' })?.selected).toBeNull()
    expect(strategyTradeSelection([run], 'c', 'A', { ...focus, configKey: 'new' })?.selected).toBe(0)
  })

  it('默认只看价格，异步标记只在标记视图显示，切回来直接恢复两个来源的最新结果', () => {
    const draw = vi.fn()
    const api = { setSeriesMarkers: draw } as unknown as ChartApi
    const marker: SeriesMarker = { id: 's', time: 10, position: 'belowBar', shape: 'arrowUp', color: 'red' }
    const pine = { ...marker, id: 'p' }
    setStrategyMarkers(api, 'script', [marker])
    expect(draw).not.toHaveBeenCalled()
    const hide = showStrategyMarkers(api)
    expect(draw).toHaveBeenLastCalledWith([marker])
    setStrategyMarkers(api, 'pine', [pine])
    expect(draw).toHaveBeenLastCalledWith([marker, pine])
    hide()
    setStrategyMarkers(api, 'script', [])
    expect(draw).toHaveBeenLastCalledWith([])
    const stop = showStrategyMarkers(api)
    expect(draw).toHaveBeenLastCalledWith([pine])
    stop()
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

  it('只给有完整出场的交易连线，允许同柱开平，只有焦点带方向和盈亏', () => {
    const sameBar = { ...closed, id: 1, exitTime: closed.entryTime, exitBar: 0, pnl: 0 }
    const links = strategyTradeLinks(
      [closed, sameBar, { ...closed, open: true }, { ...closed, exitTime: null }, { ...closed, exitPrice: null }],
      0,
      'links',
    )
    expect(links).toHaveLength(2)
    expect(links[0]).toMatchObject({
      fromTime: 10,
      fromPrice: 100,
      toTime: 20,
      toPrice: 101,
      profit: false,
      focus: { title: '空', body: '-1', exit: 'buy' },
    })
    expect(links[1]).toMatchObject({ fromTime: 10, toTime: 10, profit: true })
    expect(links[1].focus).toBeUndefined()
  })

  it('只看价格时选中仅聚焦该笔，清空选择后不留下连线', () => {
    const trades = [closed, { ...closed, id: 1, entryTime: 12, side: 'long' as const, pnl: 1 }]
    expect(strategyTradeLinks(trades, null, 'price')).toEqual([])
    expect(strategyTradeLinks(trades, 1, 'price')).toMatchObject([
      { fromTime: 12, profit: true, focus: { title: '多', body: '+1', exit: 'sell' } },
    ])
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
    const draw = vi.fn()
    const api = { setSeriesMarkers: draw } as unknown as ChartApi
    const at = (time: number): SeriesMarker => ({
      id: String(time),
      time,
      position: 'belowBar',
      shape: 'arrowUp',
      color: 'red',
    })
    setStrategyMarkers(api, 'script', [at(10), at(20), at(30)])
    const hide = showStrategyMarkers(api, 20)
    expect(draw.mock.lastCall![0].map((item: { time: number }) => item.time)).toEqual([10, 20])
    hide()
    expect(strategyTradeLinks([closed], null, 'links', closed.exitTime! - 1)).toEqual([])
    expect(strategyTradeLinks([closed], null, 'links', closed.exitTime!)).toHaveLength(1)
  })

  it('持仓条：还没走到平仓的那笔写持仓中和当时的浮动盈亏，走到了才有平仓价', () => {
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
    const bar = (time: number, price: number, low = price, high = price) => ({ time, price, low, high })
    const at = (time: number, price: number) => tradesUntil(done, [1, 2, 3, 4], bar(time, price))
    // 2 × (103 − 100) − 进场手续费 0.2 − 走到这时付过的资金费 0.1。
    expect(at(2, 103)[0]).toMatchObject({ open: true, exitTime: null, exitPrice: null, exitBar: null })
    expect(at(2, 103)[0]!.pnl).toBeCloseTo(5.7)
    expect(at(4, 120)).toEqual([long])
    const short = tradesUntil({ ...done, trades: [{ ...long, side: 'short' }] }, [1, 2, 3, 4], bar(2, 103))
    expect(short[0]!.pnl).toBeCloseTo(-6.3)
    // 最后一根还在走：止损价没碰到之前不算平了；按收盘平的等这根走完。
    const stopped = (exitReason: 'stop-loss' | 'max-hold' | 'signal') => ({
      ...done,
      trades: [{ ...long, exitPrice: 95, exitReason, exitTrigger: exitReason === 'stop-loss' ? 95 : null }],
    })
    const open = (reason: Parameters<typeof stopped>[0], low: number, time = 4) =>
      tradesUntil(stopped(reason), [1, 2, 3, 4, 5], bar(time, 100, low, 100))[0]!.open
    expect(open('stop-loss', 100)).toBe(true)
    expect(open('stop-loss', 94)).toBe(false)
    expect(open('max-hold', 94)).toBe(true)
    expect(open('max-hold', 100, 5)).toBe(false)
    expect(open('signal', 100)).toBe(false)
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
