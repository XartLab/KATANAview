// statistic-row.test.ts —— 底部统计行（CERE-345）纯函数回归：三根 bar 的每行数值 / 文本（Delta% 一位小数、Session Δ 累计、
// 跨 UTC 日归零、trades/time 缺省 "—"、空档位回退）、单元格 fillStyle 随归一值变化（双色 / 单色 / 价格行不着色）、
// 行布局与折叠（折叠后不画行）、layoutPanes 里 stats 作为固定条不参与 45% 压缩、绘制入口的调用流水。

import { describe, expect, it } from 'vitest'
import { OFC_DEFAULT_OPTIONS } from '../options'
import { withAlpha } from '../paint'
import type { FootprintBar } from '../types'
import { layoutPanes, PANE_DIVIDER_H, PANE_MAX_RATIO, STATS_PANE_MAX_RATIO } from './panes'
import {
  computeBarStats,
  computeStatColumns,
  DEFAULT_STAT_ROWS,
  drawStatisticPane,
  formatStatCell,
  layoutStatisticRows,
  normalizeStatRows,
  sessionDeltaSeries,
  STAT_ALPHA_MAX,
  STAT_ALPHA_MIN,
  STAT_ROW_H,
  STAT_ROW_KEYS,
  STAT_ROW_LABELS,
  STAT_ROW_MAX_H,
  STAT_ROW_MIN_H,
  STAT_TITLE_H,
  statCellFill,
  statisticPaneHeight,
  statisticTooltipLines,
  statRowHeight,
  statRowMaxAbs,
  type BarStats,
} from './statistic-row'

const TICK = 0.01
const T0 = 1_700_000_000 // 2023-11-14 22:13:20 UTC

function bar(time: number, levels: Array<[price: number, bid: number, ask: number, trades?: number, dwellMs?: number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume, trades, dwellMs]) => ({
    price,
    bidVolume,
    askVolume,
    ...(trades !== undefined ? { trades } : {}),
    ...(dwellMs !== undefined ? { dwellMs } : {}),
  }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]!
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: oc ? oc[0] : prices[0]!,
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: oc ? oc[1] : prices[prices.length - 1]!,
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 三根 bar：Δ +4 / −16 / +2，量 50 / 34 / 34 */
function threeBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]]),
    bar(T0 + 60, [[100.03, 5, 5], [100.02, 20, 4]]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]]),
  ]
}

const PAL = { buy: '#0FBF9F', sell: '#F23645', neutral: '#8A93A6' }
const COIN = { volumeUnit: 'coin' as const, tick: TICK }
const alphaOf = (style: string) => Number(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/.exec(style)?.[1] ?? NaN)

describe('键集 / 默认行 / 高度', () => {
  it('十二个规范键，默认三行 Volume / Delta / Delta%；引擎 OFC_DEFAULT_OPTIONS.statsRows 与之一致、引擎出厂 showStatsPane 关', () => {
    expect(STAT_ROW_KEYS).toHaveLength(12)
    expect([...DEFAULT_STAT_ROWS]).toEqual(['volume', 'delta', 'deltaPct'])
    expect([...OFC_DEFAULT_OPTIONS.statsRows]).toEqual([...DEFAULT_STAT_ROWS])
    expect(OFC_DEFAULT_OPTIONS.showStatsPane).toBe(false)
    for (const k of STAT_ROW_KEYS) expect(STAT_ROW_LABELS[k]).toBeTruthy()
  })

  it('normalizeStatRows：保持顺序、丢未知键与重复、undefined → 默认三行', () => {
    expect(normalizeStatRows(undefined)).toEqual([...DEFAULT_STAT_ROWS])
    expect(normalizeStatRows(['vwap', 'bogus', 'bid', 'vwap', 42, 'delta'])).toEqual(['vwap', 'bid', 'delta'])
    expect(normalizeStatRows([])).toEqual([])
  })

  it('面板高度 = 行数 × 18 + 标题 20；折叠只留标题；行高按面板内高均分并钳到 [12, 28]', () => {
    expect(STAT_ROW_H).toBe(18)
    expect(STAT_TITLE_H).toBe(20)
    expect(statisticPaneHeight(3, false)).toBe(74)
    expect(statisticPaneHeight(12, false)).toBe(236)
    expect(statisticPaneHeight(0, false)).toBe(20)
    expect(statisticPaneHeight(12, true)).toBe(20)
    expect(statRowHeight(74, 3)).toBe(18)
    expect(statRowHeight(200, 3)).toBe(STAT_ROW_MAX_H)
    expect(statRowHeight(30, 3)).toBe(STAT_ROW_MIN_H)
    expect(statRowHeight(74, 0)).toBe(STAT_ROW_H)
  })
})

describe('三根 bar → 每行数值与文本', () => {
  it('coin 单位：Volume / Delta / Delta%（1 位小数）/ Session Δ 累计 / Max·Min Δ / Bid / Ask / Max Vol @ / VWAP', () => {
    const cols = computeStatColumns(threeBars(), 0, 3, { volumeUnit: 'coin' })
    expect(cols).toHaveLength(3)
    const [a, b, c] = cols as [BarStats, BarStats, BarStats]
    expect([a.volume, b.volume, c.volume]).toEqual([50, 34, 34])
    expect([a.delta, b.delta, c.delta]).toEqual([4, -16, 2])
    expect(a.deltaPct).toBeCloseTo(8, 9)
    expect(b.deltaPct).toBeCloseTo(-47.0588, 3)
    expect(c.deltaPct).toBeCloseTo(5.8824, 3)
    expect([a.sessionDelta, b.sessionDelta, c.sessionDelta]).toEqual([4, -12, -10])
    expect([a.maxDelta, b.maxDelta, c.maxDelta]).toEqual([6, 0, 9])
    expect([a.minDelta, b.minDelta, c.minDelta]).toEqual([-4, -16, -7])
    expect([a.bid, b.bid, c.bid]).toEqual([23, 25, 16])
    expect([a.ask, b.ask, c.ask]).toEqual([27, 9, 18])
    expect([a.maxVolumePrice, b.maxVolumePrice, c.maxVolumePrice]).toEqual([100.01, 100.02, 100.03])
    expect(a.vwap).toBeCloseTo(100.01, 9)
    expect(b.vwap).toBeCloseTo(100.0229, 3)
    expect(c.vwap).toBeCloseTo(100.0388, 3)
    expect(a.trades).toBeUndefined()
    expect(a.time).toBeUndefined()

    const text = (s: BarStats) => Object.fromEntries(STAT_ROW_KEYS.map((k) => [k, formatStatCell(k, s[k], COIN)]))
    expect(text(a)).toEqual({
      volume: '50.00',
      delta: '+4.00',
      deltaPct: '+8.0%',
      sessionDelta: '+4.00',
      maxDelta: '+6.00',
      minDelta: '-4.00',
      bid: '23.00',
      ask: '27.00',
      trades: '—',
      time: '—',
      maxVolumePrice: '100.01',
      vwap: '100.01',
    })
    expect(text(b)).toMatchObject({ delta: '-16.00', deltaPct: '-47.1%', sessionDelta: '-12.00', maxDelta: '0.00', vwap: '100.02' })
    expect(text(c)).toMatchObject({ delta: '+2.00', deltaPct: '+5.9%', sessionDelta: '-10.00', minDelta: '-7.00', maxVolumePrice: '100.03', vwap: '100.04' })
  })

  it('usd 单位：数量类按档价折算（Volume = Σ量×价），Delta% 不受单位量级影响，缩写 K', () => {
    const [a] = computeStatColumns(threeBars(), 0, 1, { volumeUnit: 'usd' })
    expect(a!.volume).toBeCloseTo(10 * 100.02 + 30 * 100.01 + 10 * 100, 6)
    expect(a!.delta).toBeCloseTo(2 * 100.02 + 6 * 100.01 - 4 * 100, 6)
    expect(formatStatCell('volume', a!.volume, { volumeUnit: 'usd', tick: TICK })).toBe('5.0K')
    expect(formatStatCell('delta', a!.delta, { volumeUnit: 'usd', tick: TICK })).toBe('+400')
    expect(formatStatCell('deltaPct', a!.deltaPct, { volumeUnit: 'usd', tick: TICK })).toBe('+8.0%')
  })

  it('可见窗口只算 [startIdx, startIdx+count)，但 Session Δ 仍从序列头累计', () => {
    const cols = computeStatColumns(threeBars(), 1, 5, { volumeUnit: 'coin' })
    expect(cols).toHaveLength(2)
    expect(cols.map((c) => c.sessionDelta)).toEqual([-12, -10])
    expect(computeStatColumns(threeBars(), 5, 2, { volumeUnit: 'coin' })).toEqual([])
  })

  it('Session Δ 跨 UTC 日归零（volume-profile.sessionStartOf 同一日界）', () => {
    const bars = [bar(T0, [[100, 1, 5]]), bar(T0 + 60, [[100, 2, 3]]), bar(T0 + 86_400, [[100, 0, 7]]), bar(T0 + 86_460, [[100, 9, 1]])]
    expect(sessionDeltaSeries(bars, 'coin')).toEqual([4, 5, 7, -1])
    expect(sessionDeltaSeries(bars, 'coin', 2)).toEqual([4, 5])
  })

  it('trades / time：档级求和（bar.trades 优先）；毫秒 → 秒一位小数；数据源未提供 → undefined / "—"', () => {
    const withData = bar(T0, [[100.01, 1, 2, 3, 400], [100.0, 4, 5, 2, 600]])
    const s = computeBarStats(withData, { volumeUnit: 'coin' })
    expect(s.trades).toBe(5)
    expect(s.time).toBeCloseTo(1, 9)
    expect(formatStatCell('trades', s.trades, COIN)).toBe('5')
    expect(formatStatCell('time', s.time, COIN)).toBe('1.0s')
    const s2 = computeBarStats({ ...withData, trades: 9 }, { volumeUnit: 'coin' })
    expect(s2.trades).toBe(9)
    const none = computeBarStats(bar(T0, [[100.01, 1, 2]]), { volumeUnit: 'coin' })
    expect(none.trades).toBeUndefined()
    expect(none.time).toBeUndefined()
    expect(formatStatCell('trades', none.trades, COIN)).toBe('—')
    expect(formatStatCell('time', undefined, COIN)).toBe('—')
    expect(formatStatCell('delta', NaN, COIN)).toBe('—')
  })

  it('聚合视图 POC 覆盖 bar.pocPrice；空档位（klines 回退）用 bar 级汇总、usd 按收盘价折算，档级极值 / VWAP 不可得', () => {
    const b = bar(T0, [[100.02, 4, 6], [100.01, 12, 18]])
    expect(computeBarStats(b, { volumeUnit: 'coin', pocPrice: 100.02 }).maxVolumePrice).toBe(100.02)
    expect(computeBarStats(b, { volumeUnit: 'coin', pocPrice: 0 }).maxVolumePrice).toBe(100.01)
    const empty: FootprintBar = { ...b, levels: [], totalVolume: 40, delta: -8, bidVolume: 24, askVolume: 16, pocPrice: 0, pocVolume: 0, close: 100 }
    const e = computeBarStats(empty, { volumeUnit: 'usd' })
    expect(e.volume).toBe(4000)
    expect(e.delta).toBe(-800)
    expect(e.bid).toBe(2400)
    expect(e.ask).toBe(1600)
    expect(e.deltaPct).toBeCloseTo(-20, 9)
    expect(e.maxDelta).toBeUndefined()
    expect(e.minDelta).toBeUndefined()
    expect(e.vwap).toBeUndefined()
    expect(e.maxVolumePrice).toBeUndefined()
    const zero = computeBarStats({ ...empty, totalVolume: 0, delta: 0, bidVolume: 0, askVolume: 0 }, { volumeUnit: 'coin' })
    expect(zero.deltaPct).toBeUndefined()
  })
})

describe('单元格 fillStyle 随归一值变化', () => {
  const cols = computeStatColumns(threeBars(), 0, 3, { volumeUnit: 'coin' })

  it('归一分母 = 可见范围 max |v|；价格行恒 0', () => {
    expect(statRowMaxAbs(cols, 'delta')).toBe(16)
    expect(statRowMaxAbs(cols, 'volume')).toBe(50)
    expect(statRowMaxAbs(cols, 'sessionDelta')).toBe(12)
    expect(statRowMaxAbs(cols, 'vwap')).toBe(0)
    expect(statRowMaxAbs(cols, 'trades')).toBe(0)
  })

  it('signed 行：正 → 买色、负 → 卖色，alpha 由 0.08 线性到 0.62；0 / 缺省 / 无分母不着色', () => {
    const pos = statCellFill('delta', 4, 16, PAL)!
    const neg = statCellFill('delta', -16, 16, PAL)!
    expect(pos.startsWith('rgba(15, 191, 159')).toBe(true) // #0FBF9F
    expect(neg.startsWith('rgba(242, 54, 69')).toBe(true) // #F23645
    expect(alphaOf(pos)).toBeCloseTo(STAT_ALPHA_MIN + 0.25 * (STAT_ALPHA_MAX - STAT_ALPHA_MIN), 9)
    expect(alphaOf(neg)).toBeCloseTo(STAT_ALPHA_MAX, 9)
    expect(alphaOf(statCellFill('delta', 8, 16, PAL)!)).toBeGreaterThan(alphaOf(pos))
    expect(statCellFill('delta', 0, 16, PAL)).toBeNull()
    expect(statCellFill('delta', undefined, 16, PAL)).toBeNull()
    expect(statCellFill('delta', 5, 0, PAL)).toBeNull()
    expect(statCellFill('deltaPct', -47, 47, PAL)).toBe(withAlpha(PAL.sell, STAT_ALPHA_MAX))
  })

  it('unsigned 行单色：Volume / Trades / Time 中性色，Bid 卖色，Ask 买色；价格行不着色', () => {
    expect(statCellFill('volume', 50, 50, PAL)).toBe(withAlpha(PAL.neutral, STAT_ALPHA_MAX))
    expect(statCellFill('volume', 25, 50, PAL)).toBe(withAlpha(PAL.neutral, 0.35)) // 0.08 + 0.5 × 0.54，取三位小数
    expect(statCellFill('volume', 12.5, 50, PAL)).toBe('rgba(138, 147, 166, 0.215)') // 无浮点尾数
    expect(statCellFill('trades', 3, 6, PAL)!.startsWith('rgba(138, 147, 166')).toBe(true)
    expect(statCellFill('bid', 23, 25, PAL)!.startsWith('rgba(242, 54, 69')).toBe(true)
    expect(statCellFill('ask', 27, 27, PAL)).toBe(withAlpha(PAL.buy, STAT_ALPHA_MAX))
    expect(statCellFill('vwap', 100.01, 100.01, PAL)).toBeNull()
    expect(statCellFill('maxVolumePrice', 100.01, 100.01, PAL)).toBeNull()
  })
})

describe('行 / 单元格布局', () => {
  const cols = computeStatColumns(threeBars(), 0, 3, { volumeUnit: 'coin' })
  const xAt = (i: number) => 100 + i * 80
  const geom = (height: number, collapsed = false, barW = 80) => ({ top: 300, height, plotW: 836, barW, xAt, collapsed })

  it('自然高度：三行 × 18，列 x = xAt(i)、宽 barW − 1、单元格高 rowH − 1，fill / text 逐格给出', () => {
    const L = layoutStatisticRows(cols, DEFAULT_STAT_ROWS, geom(74), { ...COIN, palette: PAL })
    expect(L.rowH).toBe(18)
    expect(L.rows.map((r) => [r.key, r.label, r.y, r.h])).toEqual([
      ['volume', 'Volume', 320, 18],
      ['delta', 'Delta', 338, 18],
      ['deltaPct', 'Delta %', 356, 18],
    ])
    expect(L.cells).toHaveLength(9)
    const c = L.cells.find((x) => x.key === 'delta' && x.i === 1)!
    expect(c).toMatchObject({ x: 180, y: 338, w: 79, h: 17, text: '-16.00', showText: true })
    expect(c.fill).toBe(withAlpha(PAL.sell, STAT_ALPHA_MAX))
    const v0 = L.cells.find((x) => x.key === 'volume' && x.i === 0)!
    expect(v0.fill).toBe(withAlpha(PAL.neutral, STAT_ALPHA_MAX))
    expect(L.cells.filter((x) => x.key === 'deltaPct').map((x) => x.text)).toEqual(['+8.0%', '-47.1%', '+5.9%'])
  })

  it('折叠后不产生行与单元格', () => {
    const L = layoutStatisticRows(cols, DEFAULT_STAT_ROWS, geom(74, true), { ...COIN, palette: PAL })
    expect(L.rows).toEqual([])
    expect(L.cells).toEqual([])
  })

  it('拖矮：行高钳到 12 后放不下的整行裁掉；拖高：行高最多 28', () => {
    const short = layoutStatisticRows(cols, DEFAULT_STAT_ROWS, geom(50), { ...COIN, palette: PAL })
    expect(short.rowH).toBe(12)
    expect(short.rows.map((r) => r.key)).toEqual(['volume', 'delta'])
    const tall = layoutStatisticRows(cols, DEFAULT_STAT_ROWS, geom(300), { ...COIN, palette: PAL })
    expect(tall.rowH).toBe(28)
    expect(tall.rows).toHaveLength(3)
  })

  it('文本只在放得下时显示（10px 等宽 ≈ 6.2px/字，可用宽 barW − 2）', () => {
    const wide = layoutStatisticRows(cols, ['volume'], geom(38, false, 80), { ...COIN, palette: PAL })
    expect(wide.cells.every((c) => c.showText)).toBe(true)
    const narrow = layoutStatisticRows(cols, ['volume'], geom(38, false, 22), { ...COIN, palette: PAL })
    expect(narrow.cells.every((c) => !c.showText)).toBe(true)
    expect(narrow.cells.every((c) => c.fill !== null)).toBe(true) // 放不下只留底色
    const usd = computeStatColumns(threeBars(), 0, 3, { volumeUnit: 'usd' })
    const mid = layoutStatisticRows(usd, ['volume', 'delta'], geom(56, false, 30), { volumeUnit: 'usd', tick: TICK, palette: PAL })
    expect(mid.cells.filter((c) => c.key === 'volume').map((c) => [c.text, c.showText])).toEqual([
      ['5.0K', true],
      ['3.4K', true],
      ['3.4K', true],
    ])
  })
})

describe('layoutPanes：stats 是固定条', () => {
  const W = 900
  const H = 500
  const AXIS_W = 64
  const AXIS_H = 20

  it('紧贴主图之下、高度不参与 45% 压缩；其余子面板在剩余高度内压缩', () => {
    const L = layoutPanes(W, H, AXIS_W, AXIS_H, [
      { kind: 'stats', height: 74 },
      { kind: 'cvd', height: 150 },
    ])
    expect(L.panes.map((p) => [p.kind, p.dividerTop, p.top, p.height])).toEqual([
      ['stats', 248, 252, 74],
      ['cvd', 326, 330, 150],
    ])
    expect(L.mainH).toBe(248)
    // 同样的 cvd 单独布局：top 也是 330 —— stats 在上方不改变下方面板的位置
    expect(layoutPanes(W, H, AXIS_W, AXIS_H, [{ kind: 'cvd', height: 150 }]).panes[0]!.top).toBe(330)
    // delta 120 + cvd 150 在扣掉 stats 后的 (480 − 74) × 0.45 − 12 ≈ 170.7 内压缩，stats 原样
    const L2 = layoutPanes(W, H, AXIS_W, AXIS_H, [
      { kind: 'stats', height: 74 },
      { kind: 'delta', height: 120 },
      { kind: 'cvd', height: 150 },
    ])
    expect(L2.panes[0]).toMatchObject({ kind: 'stats', height: 74 })
    const flexSum = L2.panes[1]!.height + L2.panes[2]!.height
    expect(flexSum).toBeLessThanOrEqual((480 - 74) * PANE_MAX_RATIO - 3 * PANE_DIVIDER_H)
    expect(L2.mainH).toBe(480 - 74 - flexSum - 3 * PANE_DIVIDER_H)
  })

  it('stats 自身封顶 STATS_PANE_MAX_RATIO（十二行 236px 在 200 高画布上被裁到 90）', () => {
    const L = layoutPanes(W, 200, AXIS_W, AXIS_H, [{ kind: 'stats', height: 236 }])
    expect(STATS_PANE_MAX_RATIO).toBe(0.5)
    expect(L.panes[0]!.height).toBe(Math.floor(180 * STATS_PANE_MAX_RATIO))
    expect(L.mainH).toBe(180 - 90 - PANE_DIVIDER_H)
  })

  it('没有 stats 时与 CERE-327 原公式逐字节一致（含压缩分支）', () => {
    const legacy = (enabled: Array<{ kind: 'delta' | 'cvd'; height: number }>) => {
      const avail = H - AXIS_H
      const defs = enabled.map((d) => ({ ...d }))
      const dividers = defs.length * PANE_DIVIDER_H
      let sub = defs.reduce((s, d) => s + d.height, 0)
      const maxSub = Math.max(0, avail * PANE_MAX_RATIO - dividers)
      if (sub > maxSub && sub > 0) {
        const k = maxSub / sub
        for (const d of defs) d.height = Math.max(40, Math.floor(d.height * k))
        sub = defs.reduce((s, d) => s + d.height, 0)
      }
      return { mainH: avail - sub - dividers, heights: defs.map((d) => d.height) }
    }
    for (const enabled of [
      [],
      [{ kind: 'delta' as const, height: 120 }],
      [{ kind: 'cvd' as const, height: 150 }],
      [{ kind: 'delta' as const, height: 120 }, { kind: 'cvd' as const, height: 150 }],
      [{ kind: 'delta' as const, height: 300 }, { kind: 'cvd' as const, height: 300 }],
    ]) {
      const L = layoutPanes(W, H, AXIS_W, AXIS_H, enabled)
      const ref = legacy(enabled)
      expect(L.mainH).toBe(ref.mainH)
      expect(L.panes.map((p) => p.height)).toEqual(ref.heights)
    }
  })
})

describe('drawStatisticPane 调用流水 / tooltip', () => {
  type Call = { fn: string; args: unknown[]; fillStyle: string; strokeStyle: string; font: string; textAlign: string }
  function recorder() {
    const calls: Call[] = []
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      lineWidth: 0,
      fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, font: ctx.font, textAlign: ctx.textAlign }),
      strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, font: ctx.font, textAlign: ctx.textAlign }),
      fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, font: ctx.font, textAlign: ctx.textAlign }),
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
  }
  const theme = {
    text: '#9598a1',
    labelText: '#B8BEC8',
    fpText: '#f2f2f2',
    paneBorder: '#333333',
  } as unknown as Parameters<typeof drawStatisticPane>[2]['t']
  const pane = { kind: 'stats' as const, dividerTop: 402, top: 406, height: 74 }
  const params = (over: Partial<Parameters<typeof drawStatisticPane>[2]> = {}) => ({
    t: theme,
    cols: computeStatColumns(threeBars(), 0, 3, { volumeUnit: 'coin' }),
    rows: DEFAULT_STAT_ROWS,
    plotW: 836,
    axisW: 64,
    w: 900,
    barW: 80,
    xAt: (i: number) => 596 + i * 80,
    hoverIdx: -1,
    collapsed: false,
    volumeUnit: 'coin' as const,
    tick: TICK,
    palette: PAL,
    ...over,
  })

  it('标题 → 行分隔线 + 右轴行标签 → 底色 → 白字 → 悬停列框', () => {
    const { ctx, calls } = recorder()
    drawStatisticPane(ctx, pane, params({ hoverIdx: 1 }))
    const texts = calls.filter((c) => c.fn === 'fillText')
    expect(texts[0]).toMatchObject({ args: ['▾ STATISTIC', 8, 411], fillStyle: '#B8BEC8' })
    const labels = texts.filter((c) => c.args[1] === 842).map((c) => c.args[0])
    expect(labels).toEqual(['Volume', 'Delta', 'Delta %'])
    const cellTexts = texts.filter((c) => c.font === '10px "JetBrains Mono", ui-monospace, monospace')
    expect(cellTexts).toHaveLength(9)
    expect(cellTexts.every((c) => c.fillStyle === '#f2f2f2' && c.textAlign === 'center')).toBe(true)
    expect(cellTexts.find((c) => c.args[0] === '-16.00')!.args.slice(1)).toEqual([676 + 40, 444 + 9])
    const fills = calls.filter((c) => c.fn === 'fillRect' && (c.args[3] as number) === 16)
    expect(fills).toHaveLength(9) // 三行 × 三列全部非零
    expect(fills.find((c) => c.args[0] === 676 && c.args[1] === 445)!.fillStyle).toBe(withAlpha(PAL.sell, STAT_ALPHA_MAX))
    const sep = calls.filter((c) => c.fn === 'fillRect' && (c.args[3] as number) === 1)
    expect(sep.map((c) => c.args[1])).toEqual([426, 444, 462])
    const hover = calls.filter((c) => c.fn === 'strokeRect')
    expect(hover).toHaveLength(1)
    expect(hover[0]!.args).toEqual([676.5, 426.5, 79, 53])
  })

  it('折叠后只画标题（▸），不画行 / 单元格', () => {
    const { ctx, calls } = recorder()
    drawStatisticPane(ctx, { ...pane, height: 20 }, params({ collapsed: true, cols: [] }))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ fn: 'fillText', args: ['▸ STATISTIC', 8, 411] })
  })

  it('没有勾选行时只有标题', () => {
    const { ctx, calls } = recorder()
    drawStatisticPane(ctx, { ...pane, height: 20 }, params({ rows: [] }))
    expect(calls.map((c) => c.fn)).toEqual(['fillText'])
  })

  it('tooltip：Bar #n · HH:MM + 有值指标两项一行', () => {
    const bars = threeBars()
    const cols = computeStatColumns(bars, 0, 3, { volumeUnit: 'coin' })
    const lines = statisticTooltipLines(bars[1]!, 1, cols[1]!, COIN)
    const d = new Date((T0 + 60) * 1000)
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    expect(lines[0]).toBe(`Bar #1 · ${hhmm}`)
    expect(lines.slice(1)).toEqual([
      'Volume 34.00 · Delta -16.00',
      'Delta % -47.1% · Session Δ -12.00',
      'Max Δ 0.00 · Min Δ -16.00',
      'Bid 25.00 · Ask 9.00',
      'Max Vol @ 100.02 · VWAP 100.02',
    ])
  })
})
