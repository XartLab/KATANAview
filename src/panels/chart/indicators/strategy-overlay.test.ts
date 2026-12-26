// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, ChartMouseEvent, ChartPrimitive, PrimitiveScope, SeriesMarker } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { BacktestTrade } from '../../../connections/sources/research'
import type { StrategyRun } from '../../kit/order/strategy-runs'
import { drawHoldingStrip } from './holding-strip'
import {
  barSnapshot,
  intervalCadence,
  runFingerprint,
  setStrategyMarkers,
  showStrategyMarkers,
  strategyTradeLinks,
  strategyTradeSelection,
} from './strategy-overlay'
import { adjustBars } from '@katanaview/market/adjust'
import { simFactors } from '@katanaview/market/sim'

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

describe('回测的重跑指纹（#3039：回测口径跟图上的复权开关一致）', () => {
  // 模拟深主板 004998 在 2026-06-15 除权（10 送 3 派 5）：用模拟的后复权因子把同一段日线换成前复权，头尾时刻不变。
  const DAY = 86_400_000
  const start = Date.parse('2026-06-10T00:00:00Z')
  const raw = Array.from({ length: 6 }, (_, index) => ({
    time: start + index * DAY,
    open: 10,
    high: 10.2,
    low: 9.8,
    close: 10,
    volume: 1000,
  }))
  const factors = simFactors('004998.XSHE')
  const forward = adjustBars(raw, factors, 'forward')

  it('切复权：头尾时刻不变，指纹也变（原来只看根数与头尾时刻，报告不重跑）', () => {
    expect(forward[0]!.time).toBe(raw[0]!.time)
    expect(forward[0]!.open).not.toBe(raw[0]!.open)
    expect(runFingerprint(forward, 'forward')).not.toBe(runFingerprint(raw, 'none'))
    // 先换方式、K 线还没到：也重跑一次（价没换时结果相同，报告上写的口径跟着变）。
    expect(runFingerprint(raw, 'forward')).not.toBe(runFingerprint(raw, 'none'))
  })

  it('末根没收盘：只有最低、最高价或成交量变了，也重跑（止损会在这时候碰到）', () => {
    const last = raw.at(-1)!
    for (const change of [{ low: last.low - 5 }, { high: last.high + 5 }, { volume: last.volume + 1 }])
      expect(runFingerprint([...raw.slice(0, -1), { ...last, ...change }], 'none')).not.toBe(
        runFingerprint(raw, 'none'),
      )
  })

  it('同一段 K 线、同一个方式：指纹不变，不重跑', () => {
    expect(runFingerprint([...raw], 'none')).toBe(runFingerprint(raw, 'none'))
    expect(runFingerprint([], 'none')).toBe('0')
  })
})

describe('回测用的那段行情', () => {
  it('新 K 线到了、报告还没重算完：请求里的 K 线、时间和价格仍是发出去那一刻的，根数一样', () => {
    const bar = (time: number, close: number) => ({ time, open: 1, high: 9, low: 1, close, volume: 1 })
    const live = [bar(0, 2), bar(60_000, 3)]
    const taken = barSnapshot(live)
    live[1]!.close = 7
    live.push(bar(120_000, 8))
    expect(taken.bars).toEqual([bar(0, 2), bar(60_000, 3)])
    expect(taken.times).toEqual([0, 60_000])
    expect(taken.prices).toEqual({ firstOpen: 1, closes: [2, 3] })
  })
})
