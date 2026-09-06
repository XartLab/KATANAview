// cvd.test.ts —— CVD 指标纯函数回归（cvd-indicator.md v2 / ATAS Cumulative Delta，CERE-339）：
// 累计重置三种（never / session / daily）、delta candles OHLC、四种背离各一条合成序列、tooltip 文案与面板标签。
// v1 的 PRD 示例（reliable 标记）仍在 signals.test.ts 里，这里只补 v2 新增面。
import { describe, expect, it } from 'vitest'
import { computeCvd, computeCvdCandles, cvdDivergenceClasses, detectCvdDivergences, type CvdPoint } from './cvd'
import { cvdPaneLabel, paneTooltipLines, type OfcPane } from './render/panes'
import type { FootprintBar, FootprintLevel } from './types'

const T0 = 1_700_000_000
/** 2023-11-15 00:00:00 UTC（= 19676 × 86400），日界测试用 */
const DAY = 1_700_006_400

type Spec = Partial<Pick<FootprintBar, 'time' | 'open' | 'high' | 'low' | 'close' | 'delta' | 'totalVolume'>> & {
  levels?: Array<[price: number, bid: number, ask: number]>
}

/** 合成 bar：默认 high/low 平（不产生价格摆动点）、单档零量；delta 缺省 = Σ(ask − bid) */
function mk(i: number, s: Spec = {}): FootprintBar {
  const lv: FootprintLevel[] = (s.levels ?? [[100, 0, 0]]).map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const bidVolume = lv.reduce((a, l) => a + l.bidVolume, 0)
  const askVolume = lv.reduce((a, l) => a + l.askVolume, 0)
  return {
    time: s.time ?? T0 + i * 60,
    open: s.open ?? 100,
    high: s.high ?? 100,
    low: s.low ?? 100,
    close: s.close ?? 100,
    levels: lv,
    totalVolume: s.totalVolume ?? bidVolume + askVolume,
    delta: s.delta ?? askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: lv[0].price,
    pocVolume: lv[0].bidVolume + lv[0].askVolume,
  }
}

const seq = (deltas: number[], extra: (i: number) => Spec = () => ({})) => deltas.map((delta, i) => mk(i, { delta, ...extra(i) }))

describe('computeCvd 累计重置（ATAS Never / Session / Daily）', () => {
  it('never（默认）：一路累计、reset 恒 false；位置参数 reliableMin 与对象参数等价', () => {
    const bars = seq([10, 20, 30, 40])
    const a = computeCvd(bars)
    expect(a.map((p) => p.cvd)).toEqual([10, 30, 60, 100])
    expect(a.every((p) => !p.reset)).toBe(true)
    expect(computeCvd(bars, 3).map((p) => p.reliable)).toEqual([false, false, false, true])
    expect(computeCvd(bars, { reliableMin: 3 }).map((p) => p.reliable)).toEqual([false, false, false, true])
  })

  it('daily：跨 UTC 日界从 0 重新累计，reliable 连续计数也从头来', () => {
    const times = [DAY - 120, DAY - 60, DAY, DAY + 60, DAY + 120]
    const bars = seq([10, 20, 30, 40, 50], (i) => ({ time: times[i] }))
    const out = computeCvd(bars, { reset: 'daily' })
    expect(out.map((p) => p.cvd)).toEqual([10, 30, 30, 70, 120])
    expect(out.map((p) => p.reset)).toEqual([false, false, true, false, false])
    expect(out.map((p) => p.reliable)).toEqual([false, false, false, false, true])
    // 不重置时第 3 根起就可靠——对照组
    expect(computeCvd(bars).map((p) => p.reliable)).toEqual([false, false, true, true, true])
  })

  it('daily 的日界可用 dayOffsetSec 平移：偏移 1h 后同一组 bar 不再跨界', () => {
    const times = [DAY - 120, DAY - 60, DAY, DAY + 60, DAY + 120]
    const bars = seq([10, 20, 30, 40, 50], (i) => ({ time: times[i] }))
    expect(computeCvd(bars, { reset: 'daily', dayOffsetSec: 3600 }).map((p) => p.cvd)).toEqual([10, 30, 60, 100, 150])
  })

  it('session：相邻 bar 时间差 ≥ sessionGapSec（默认 4h）视为新 session；阈值可调', () => {
    const times = [T0, T0 + 60, T0 + 120, T0 + 120 + 5 * 3600, T0 + 180 + 5 * 3600]
    const bars = seq([10, 10, 10, 10, 10], (i) => ({ time: times[i] }))
    const out = computeCvd(bars, { reset: 'session' })
    expect(out.map((p) => p.cvd)).toEqual([10, 20, 30, 10, 20])
    expect(out.map((p) => p.reset)).toEqual([false, false, false, true, false])
    expect(computeCvd(bars, { reset: 'session', sessionGapSec: 6 * 3600 }).map((p) => p.cvd)).toEqual([10, 20, 30, 40, 50])
  })

  it('deltaPct = delta / totalVolume × 100（总量 0 → 0）', () => {
    const bars = [mk(0, { delta: 50, totalVolume: 200 }), mk(1, { delta: -30, totalVolume: 0 })]
    expect(computeCvd(bars).map((p) => p.deltaPct)).toEqual([25, 0])
  })
})

describe('computeCvdCandles（ATAS delta candles OHLC）', () => {
  // 三档：100 档 bid 10（−10）、101 档 ask 30（+30）、102 档 bid 5（−5）→ bar delta = +15
  const LV: Array<[number, number, number]> = [
    [100, 10, 0],
    [101, 0, 30],
    [102, 5, 0],
  ]

  it('open = 上一根 close（首根 0），close = open + delta；阳 bar 从低到高走档、阴 bar 从高到低走档', () => {
    const bars = [
      mk(0, { levels: LV, open: 100, close: 102 }), // 阳：0 → −10 → 20 → 15
      mk(1, { levels: LV, open: 102, close: 100 }), // 阴：15 → 10 → 40 → 30
    ]
    const c = computeCvdCandles(bars)
    expect(c[0]).toEqual({ open: 0, high: 20, low: -10, close: 15, delta: 15, reset: false })
    expect(c[1]).toEqual({ open: 15, high: 40, low: 10, close: 30, delta: 15, reset: false })
  })

  it('bar.delta 与档位不一致时 close 以 bar.delta 为准，high/low 至少包住 close', () => {
    const bars = [mk(0, { levels: LV, open: 100, close: 102 }), mk(1, { levels: [[100, 0, 5]], delta: -20 })]
    const c = computeCvdCandles(bars)
    expect(c[1]).toEqual({ open: 15, high: 20, low: -5, close: -5, delta: -20, reset: false })
  })

  it('daily 重置：新一天第一根 open 回到 0 并标 reset', () => {
    const bars = [mk(0, { levels: LV, open: 100, close: 102, time: DAY - 60 }), mk(1, { levels: LV, open: 100, close: 102, time: DAY })]
    const c = computeCvdCandles(bars, { reset: 'daily' })
    expect(c[1]).toEqual({ open: 0, high: 20, low: -10, close: 15, delta: 15, reset: true })
    expect(computeCvdCandles(bars)[1].open).toBe(15)
  })
})

describe('detectCvdDivergences 四种背离（价格摆动点 vs CVD 摆动点，swing=2）', () => {
  const HIGHS_UP = [101, 102, 103, 102, 101, 102, 103, 104, 103, 102, 101, 100] // 摆动高点 @2=103、@7=104
  const HIGHS_DOWN = [101, 102, 103, 102, 101, 102, 102.5, 102.8, 102.5, 102, 101, 100] // 摆动高点 @2=103、@7=102.8
  const LOWS_DOWN = [99, 98, 97, 98, 99, 98, 97.5, 96, 97.5, 98, 99, 99] // 摆动低点 @2=97、@7=96
  const LOWS_UP = [99, 98, 96, 98, 99, 98, 97.5, 97, 97.5, 98, 99, 99] // 摆动低点 @2=96、@7=97
  const flatLow = () => ({ low: 90 })
  const flatHigh = () => ({ high: 110 })

  it('Regular Bearish：价格更高高点、CVD 更低高点', () => {
    const bars = seq([10, 10, 10, -5, -5, -5, -5, -5, -5, -5, 0, 0], (i) => ({ high: HIGHS_UP[i], ...flatLow() }))
    const out = detectCvdDivergences(bars, computeCvd(bars))
    expect(out).toEqual([{ kind: 'regularBear', side: 'bear', fromIdx: 2, toIdx: 7, fromPrice: 103, toPrice: 104, fromCvd: 30, toCvd: 15 }])
  })

  it('Hidden Bearish：价格更低高点、CVD 更高高点——默认只查 regular，需显式 kinds', () => {
    const bars = seq(new Array<number>(12).fill(5), (i) => ({ high: HIGHS_DOWN[i], ...flatLow() }))
    const cvd = computeCvd(bars)
    expect(detectCvdDivergences(bars, cvd)).toEqual([])
    const out = detectCvdDivergences(bars, cvd, { kinds: ['hidden'] })
    expect(out).toEqual([{ kind: 'hiddenBear', side: 'bear', fromIdx: 2, toIdx: 7, fromPrice: 103, toPrice: 102.8, fromCvd: 25, toCvd: 50 }])
    expect(detectCvdDivergences(bars, cvd, { kinds: cvdDivergenceClasses('both') })).toEqual(out)
  })

  it('Regular Bullish：价格更低低点、CVD 更高低点', () => {
    const bars = seq([-5, -5, -5, 5, 5, 5, 5, 5, 5, 5, 0, 0], (i) => ({ low: LOWS_DOWN[i], ...flatHigh() }))
    const out = detectCvdDivergences(bars, computeCvd(bars))
    expect(out).toEqual([{ kind: 'regularBull', side: 'bull', fromIdx: 2, toIdx: 7, fromPrice: 97, toPrice: 96, fromCvd: -15, toCvd: 0 }])
  })

  it('Hidden Bullish：价格更高低点、CVD 更低低点', () => {
    const bars = seq(Array(12).fill(-5), (i) => ({ low: LOWS_UP[i], ...flatHigh() }))
    const out = detectCvdDivergences(bars, computeCvd(bars), { kinds: ['regular', 'hidden'] })
    expect(out).toEqual([{ kind: 'hiddenBull', side: 'bull', fromIdx: 2, toIdx: 7, fromPrice: 96, toPrice: 97, fromCvd: -25, toCvd: -50 }])
  })

  it('两点相距 > lookback 或中间跨累计重置 → 不比较', () => {
    const bars = seq([10, 10, 10, -5, -5, -5, -5, -5, -5, -5, 0, 0], (i) => ({ high: HIGHS_UP[i], ...flatLow() }))
    expect(detectCvdDivergences(bars, computeCvd(bars), { lookback: 3 })).toEqual([])
    // 日界落在两个摆动点之间（第 5 根起新一天）→ daily 模式下不可比
    const split = bars.map((b, i) => ({ ...b, time: i < 5 ? DAY - (5 - i) * 60 : DAY + (i - 5) * 60 }))
    expect(detectCvdDivergences(split, computeCvd(split, { reset: 'daily' }))).toEqual([])
    expect(detectCvdDivergences(split, computeCvd(split))).toHaveLength(1)
  })

  it('cvdDivergenceClasses：regular / hidden / both → 大类数组', () => {
    expect(cvdDivergenceClasses('regular')).toEqual(['regular'])
    expect(cvdDivergenceClasses('hidden')).toEqual(['hidden'])
    expect(cvdDivergenceClasses('both')).toEqual(['regular', 'hidden'])
  })
})

describe('CVD 面板 tooltip 文案与标签', () => {
  const pane: OfcPane = { kind: 'cvd', dividerTop: 0, top: 4, height: 150 }
  const bar = mk(42, { time: T0 + 42 * 60 })
  const d = new Date(bar.time * 1000)
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const pt = (cvd: number, delta: number, reliable = true): CvdPoint => ({ cvd, delta, deltaPct: 0, reliable, reset: false })
  const cvd: CvdPoint[] = []
  cvd[42] = pt(550, 300)

  it('单行：CVD: +550 · Delta: +300 · Bar #42 · HH:MM（both 无 spot 流时同样单行）', () => {
    const want = `CVD: +550 · Delta: +300 · Bar #42 · ${hhmm}`
    expect(paneTooltipLines(pane, bar, 42, cvd)).toEqual([want])
    expect(paneTooltipLines(pane, bar, 42, cvd, { cvdSource: 'both', cvdSpot: null })).toEqual([want])
  })

  it('Both 且有 spot 数据 → Futures / Spot 两行', () => {
    const spot: CvdPoint[] = []
    spot[42] = pt(100, -20)
    expect(paneTooltipLines(pane, bar, 42, cvd, { cvdSource: 'both', cvdSpot: spot })).toEqual([
      `Futures · CVD: +550 · Delta: +300 · Bar #42 · ${hhmm}`,
      'Spot · CVD: +100 · Delta: -20',
    ])
  })

  it('reliable 段开关开且该点不可靠 → 追加 · Unreliable；关时不追加', () => {
    const shaky: CvdPoint[] = []
    shaky[42] = pt(550, 300, false)
    expect(paneTooltipLines(pane, bar, 42, shaky, { cvdReliableSegments: true })[0]).toMatch(/ · Unreliable$/)
    expect(paneTooltipLines(pane, bar, 42, shaky)[0]).not.toMatch(/Unreliable/)
  })

  it('cvdPaneLabel：源降级在标签注明', () => {
    expect(cvdPaneLabel('futures', false)).toBe('CVD')
    expect(cvdPaneLabel('spot', false)).toBe('CVD (futures)')
    expect(cvdPaneLabel('both', false)).toBe('CVD (futures)')
    expect(cvdPaneLabel('spot', true)).toBe('CVD (spot)')
    expect(cvdPaneLabel('both', true)).toBe('CVD (futures + spot)')
  })
})
