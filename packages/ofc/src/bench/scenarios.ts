// bench/scenarios —— 渲染基准的共享 fixture 与场景矩阵（CERE-350 线）。
//
// draw-census（node，统计调用次数）与 frame-timing（浏览器，统计耗时）必须用同一份输入，
// 两份报告才能按 scenario id 联表。所以 fixture 与场景矩阵放在这里，两边各写一份必然漂移。
//
// 随机数是固定种子的线性同余，跨机器可复现；不要换成 Math.random。

import type { OrderflowChartEngine } from '../engine'
import type { FootprintBar, OrderBook, PrintInput, Wall } from '../types'

export const TICK = 0.01


export const T0 = 1_700_000_000

/** 造 barCount 根、每根 levelsPerBar 档的连续 bar 序列；价格随机游走，delta 有正有负 */
export function makeBars(barCount: number, levelsPerBar: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  let mid = 100
  // 固定种子的线性同余，保证跨机器可复现
  let seed = 0x2f6e2b1
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)

  for (let b = 0; b < barCount; b++) {
    mid = Number((mid + (rnd() - 0.5) * TICK * 8).toFixed(4))
    const levels = []
    for (let i = 0; i < levelsPerBar; i++) {
      const price = Number((mid + (i - levelsPerBar / 2) * TICK).toFixed(4))
      levels.push({ price, bidVolume: Math.round(rnd() * 200), askVolume: Math.round(rnd() * 200), trades: Math.round(rnd() * 40) + 1, dwellMs: Math.round(rnd() * 5000) })
    }
    const prices = levels.map((l) => l.price)
    let poc = levels[0]
    for (const l of levels) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
    const bidVolume = levels.reduce((s, l) => s + l.bidVolume, 0)
    const askVolume = levels.reduce((s, l) => s + l.askVolume, 0)
    const open = prices[Math.floor(rnd() * prices.length)]
    const close = prices[Math.floor(rnd() * prices.length)]
    bars.push({
      time: T0 + b * 60,
      open,
      high: Math.max(...prices),
      low: Math.min(...prices),
      close,
      levels,
      totalVolume: bidVolume + askVolume,
      delta: askVolume - bidVolume,
      bidVolume,
      askVolume,
      pocPrice: poc.price,
      pocVolume: poc.bidVolume + poc.askVolume,
      trades: levels.reduce((s, l) => s + (l.trades ?? 0), 0),
    })
  }
  return bars
}

export function makeBook(mid: number, depth: number): OrderBook {
  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let k = 1; k <= depth; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k])
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k])
  }
  return { bids, asks }
}

export function makePrints(bar: FootprintBar, n: number): PrintInput[] {
  const out: PrintInput[] = []
  for (let i = 0; i < n; i++) {
    const lv = bar.levels[i % bar.levels.length]
    out.push({ price: lv.price, size: 20 + ((i * 37) % 400), side: i % 2 === 0 ? 'buy' : 'sell' })
  }
  return out
}

export function makeWalls(bar: FootprintBar, n: number): Wall[] {
  const out: Wall[] = []
  for (let i = 0; i < n; i++) {
    const lv = bar.levels[i % bar.levels.length]
    out.push([bar.time * 1000, lv.price, 500 + i * 120] as const)
  }
  return out
}

export type EngineOpts = ConstructorParameters<typeof OrderflowChartEngine>[0]

export type Scenario = {
  id: string
  /** 一句话说明这个场景对应什么真实使用姿态 */
  note: string
  size: [number, number]
  bars: number
  levels: number
  opts: EngineOpts
  /** 是否喂热图/墙/大单，用于分离各图层贡献 */
  feed?: { heat?: boolean; walls?: number; prints?: number }
}

const DENSE_SIZE: [number, number] = [1600, 900]
const FULL_FEED = { heat: true, walls: 12, prints: 40 }

/**
 * LOD 由 `lodOf(barW, rowPx, fontPx, lodLabelsMinBarWidth=64, lodBlocksMinBarWidth=24)` 决定：
 * barW < 24 → candles；barW < 64 或 rowPx < fontPx+2 → blocks；否则 labels。
 * 注意 rowPx 取决于主图可用高度 / 可见价格区间——**开着三个子面板时主图变矮，行高不够，
 * 即使 barW 80 也会从 labels 降级成 blocks，数字整片不画**。每个场景的实际 LOD 由普查自行判定，
 * 不由场景名断言（见 `detectLod`）。
 */
export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'labels-lod',
    note: '出数字的最坏情形：1600x900、barW 80、15 档、子面板关（主图高 → 行高够 → LOD labels）。footprint 每格出 1~2 个数字，是 glyph atlas 要吃下的那一块。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 15,
    opts: { barWidthDefault: 80, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: false, showCvdPane: false, showVolumePane: false },
    feed: FULL_FEED,
  },
  {
    id: 'blocks-lod-dense',
    note: '密集运营姿态：1600x900、barW 40、40 档、三子面板 + 热图 + 墙 + 大单 + VRPOC 全开。行高不足 → LOD blocks（只有底色与描边）。这是 rect 的最坏情形。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 40,
    opts: { barWidthDefault: 40, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: FULL_FEED,
  },
  {
    id: 'candles-lod',
    note: '1600x900、barW 12 → LOD candles，足迹格整体不画，退化成 K 线 + 子面板。可见 bar 数最多，是 path 的最坏情形。',
    size: DENSE_SIZE,
    bars: 400,
    levels: 40,
    opts: { barWidthDefault: 12, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: FULL_FEED,
  },
  {
    id: 'blocks-lod-dense-no-heat',
    note: 'blocks-lod-dense 关掉热图。与之的差额 = 热图在 2D 回退路径下的成本。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 40,
    opts: { barWidthDefault: 40, showHeatmap: false, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: { walls: 12, prints: 40 },
  },
  {
    id: 'blocks-lod-dense-no-panes',
    note: 'blocks-lod-dense 关掉三个子面板。差额 = Delta/CVD/Volume 子面板的成本；同时主图变高，LOD 可能因此升级（见实际 LOD 列）。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 40,
    opts: { barWidthDefault: 40, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: false, showCvdPane: false, showVolumePane: false },
    feed: FULL_FEED,
  },
  {
    id: 'typical',
    note: '常规姿态：900x500、barW 48、20 档、子面板与热图开。',
    size: [900, 500],
    bars: 120,
    levels: 20,
    opts: { barWidthDefault: 48, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: { heat: true, walls: 6, prints: 20 },
  },
]
