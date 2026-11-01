// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta, levels, lookBack, priceTick, touchAfter } from './order-flow'
import { studyLabelId } from './study-labels'
import {
  emptyOutput,
  type MarkBox,
  type MarkCell,
  type MarkDot,
  type MarkLine,
  type StudyDef,
  type StudyEnv,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 足迹与价位一类的主图标注指标（照 ATAS 开源的 Technical/StackedImbalance.cs、UnfinishedAuction.cs、Exhaustion.cs、
// ImbalanceRatio.cs、MaxLevels.cs，2026-10-09 读）。都按逐笔建的柱上的价位明细算，结果画成主图上的水平线、价位格子与小块
// （StudyOutput.marks）。

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0
const output = (marks: StudyOutput['marks']): StudyOutput => ({ ...emptyOutput(), marks })

/** 堆叠失衡的两种颜色（ATAS 默认绿、深红；线宽 10px 时半透明，K 线还看得见）。 */
const ASK_BID = 'rgba(91,211,107,0.5)'
const BID_ASK = 'rgba(139,0,0,0.6)'

/**
 * 堆叠失衡（照 ATAS StackedImbalance.cs）：每根收完的柱，按有成交的价位从低到高两两斜着比——高一档的主动买超过低一档主动卖的
 * ratio%（Ask/Bid），或低一档的主动卖超过高一档主动买的 ratio%（Bid/Ask）——连着 range 档以上就在那几档各画一条线：
 * 默认往右画 length 根柱，「画到被碰到」时一直画到价格碰到那一档。只算最近 days 个会话（0 是全部）；正在形成的那根不算。
 */
export function stackedImbalance(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const ratio = n(inputs, 'ratio') / 100
  const range = Math.max(1, n(inputs, 'range'))
  const volume = n(inputs, 'volume')
  const ignoreZero = inputs.ignoreZero === true
  const length = n(inputs, 'length')
  const width = Math.max(1, n(inputs, 'lineWidth'))
  const lines: MarkLine[] = []
  const line = (bar: number, price: number, color: string) => {
    const to = inputs.tillTouch === true || length === 0 ? touchAfter(bars, bar, price) : bar + length
    lines.push({ from: bar, to, price, color, width })
  }
  /** 一串连着的失衡（flags[i] 说第 i 与 i+1 档之间）够 range 档时，在每一对的 pick 那一档画线。 */
  const runs = (flags: boolean[], pick: (pair: number) => number, color: string, bar: number) => {
    let count = 0
    for (let i = 0; i <= flags.length; i++) {
      if (i < flags.length && flags[i]) {
        count++
        continue
      }
      if (count >= range) for (let pair = i - count; pair < i; pair++) line(bar, pick(pair), color)
      count = 0
    }
  }
  for (let bar = lookBack(bars, n(inputs, 'days')); bar < bars.length - 1; bar++) {
    const rows = levels(bars[bar])
    const askBid: boolean[] = []
    const bidAsk: boolean[] = []
    for (let i = 0; i < rows.length - 1; i++) {
      const low = rows[i]
      const high = rows[i + 1]
      const askLimit = low.sell * ratio
      askBid.push(!(ignoreZero && askLimit === 0) && high.buy > askLimit && high.buy > volume)
      const bidLimit = high.buy * ratio
      bidAsk.push(!(ignoreZero && bidLimit === 0) && low.sell > bidLimit && low.sell > volume)
    }
    runs(askBid, (pair) => rows[pair + 1].price, ASK_BID, bar)
    runs(bidAsk, (pair) => rows[pair].price, BID_ASK, bar)
  }
  return output({ lines })
}

/** 未完成拍卖的颜色（ATAS：线 Crimson / Aqua、格子 Red / Blue，透明度 150/255）。 */
const AUCTION = {
  highLine: 'rgba(220,20,60,0.59)',
  lowLine: 'rgba(0,255,255,0.59)',
  high: 'rgba(255,0,0,0.59)',
  low: 'rgba(0,0,255,0.59)',
}

/**
 * 未完成拍卖（照 ATAS UnfinishedAuction.cs）：一根收完的柱，最低价那一档两边都有成交（主动买 > 0、主动卖过滤值以上），
 * 或最高价那一档两边都有成交（主动买过滤值以上、主动卖 > 0），说明那一头没拍卖完：从这根起画一条线，直到后面的价格碰到它；
 * 起点那一档、碰到的那一档都涂上格子。只算最近 days 个会话。
 */
export function unfinishedAuction(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const bidFilter = n(inputs, 'bidFilter')
  const askFilter = n(inputs, 'askFilter')
  const width = Math.max(1, n(inputs, 'lineWidth'))
  const lines: MarkLine[] = []
  const cells: MarkCell[] = []
  for (let bar = lookBack(bars, n(inputs, 'days')); bar < bars.length - 1; bar++) {
    const rows = levels(bars[bar])
    if (rows.length === 0) continue
    const low = rows[0]
    const high = rows[rows.length - 1]
    const open = (price: number, kind: 'low' | 'high') => {
      const to = touchAfter(bars, bar, price)
      lines.push({ from: bar, to, price, color: kind === 'low' ? AUCTION.lowLine : AUCTION.highLine, width })
      cells.push({ index: bar, price, color: AUCTION[kind] })
      if (to !== null) cells.push({ index: to, price, color: AUCTION[kind] })
    }
    if (low.buy > 0 && low.sell > bidFilter) open(low.price, 'low')
    if (high.buy > askFilter && high.sell > 0) open(high.price, 'high')
  }
  return output({ lines, cells })
}

/** 衰竭的颜色（ATAS：顶 Maroon / 底 Lime 的小块，透明度 70%；格子顶红、底绿）。 */
const EXHAUSTION = {
  top: 'rgba(128,0,0,0.3)',
  bottom: 'rgba(0,255,0,0.3)',
  topCell: 'rgba(255,0,0,0.45)',
  bottomCell: 'rgba(0,128,0,0.45)',
}

/**
 * 衰竭（照 ATAS Exhaustion.cs）：从最高价往下数 amount 档，主动买（Ask 模式；成交量模式是成交量）一档比一档大；
 * 或从最低价往上数 amount 档，主动卖（Bid 模式）一档比一档大——中间缺一档就不算。成立时这几档画小块，并涂上格子
 * （Ask 涂右半、Bid 涂左半、成交量整格）。正在形成的那根也算。
 */
export function exhaustion(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const amount = Math.max(2, n(inputs, 'amount'))
  const mode = String(inputs.mode)
  const cells: MarkCell[] = []
  const dots: MarkDot[] = []
  /** 从一头往里走 amount 档，值一档比一档大（中间缺一档、或不再变大就停）；够 amount 档才算。 */
  const climb = (
    rows: ReturnType<typeof levels>,
    fromTop: boolean,
    value: (row: ReturnType<typeof levels>[number]) => number,
  ) => {
    const ordered = fromTop ? [...rows].reverse() : rows
    const picked = [ordered[0]]
    for (let i = 1; i < ordered.length && picked.length < amount; i++) {
      // 按最小价位一档一档走：中间缺了一档就不算（ATAS 的 GetPriceVolumeInfo 为空时返回）。
      if (env.tick > 0 && Math.round(Math.abs(ordered[i].price - ordered[i - 1].price) / env.tick) !== 1) return null
      if (value(ordered[i]) <= value(ordered[i - 1])) break
      picked.push(ordered[i])
    }
    return picked.length === amount ? picked : null
  }
  const mark = (index: number, picked: ReturnType<typeof levels>, top: boolean, side: MarkCell['side']) => {
    for (const row of picked) {
      dots.push({ index, price: row.price, color: top ? EXHAUSTION.top : EXHAUSTION.bottom, size: 10, shape: 'square' })
      if (inputs.cells !== false)
        cells.push({ index, price: row.price, color: top ? EXHAUSTION.topCell : EXHAUSTION.bottomCell, side })
    }
  }
  bars.forEach((bar, index) => {
    const rows = levels(bar)
    if (rows.length === 0) return
    if (mode === 'volume') {
      const bottom = climb(rows, false, (row) => row.volume)
      if (bottom) mark(index, bottom, false, 'full')
      const top = climb(rows, true, (row) => row.volume)
      if (top) mark(index, top, true, 'full')
      return
    }
    if (mode === 'bid' || mode === 'bidAndAsk') {
      const bottom = climb(rows, false, (row) => row.sell)
      if (bottom) mark(index, bottom, false, 'bid')
    }
    if (mode === 'ask' || mode === 'bidAndAsk') {
      const top = climb(rows, true, (row) => row.buy)
      if (top) mark(index, top, true, 'ask')
    }
  })
  return output({ cells, dots })
}

/** 失衡比率的颜色：失衡的格子用买卖色、透明度 50%（ATAS 用足迹的 Ask / Bid 色）；数框不透明，字用深色。 */
const RATIO = {
  buy: 'rgba(91,211,107,0.5)',
  sell: 'rgba(255,90,90,0.5)',
  buyBox: '#5bd36b',
  sellBox: '#ff5a5a',
  text: '#101418',
}

/**
 * 失衡比率（照 ATAS ImbalanceRatio.cs）：每根柱从最高价往下，一档一档斜着比——这一档的主动买与低一档的主动卖（缺的档当 0）。
 * 主动买超过主动卖的 ratio 倍（主动卖是 0 也算）就涂这一档（买色），反过来涂低一档（卖色）；两边差不超过 difference 的不比
 * （没有成交的空档两边都是 0，不算失衡）。再在 Delta ≥ 0 的柱最低价下两档、Delta < 0 的柱最高价上两档放一个数框，
 * 写「买方失衡几档 x 卖方失衡几档」。正在形成的那根也算。
 */
export function imbalanceRatio(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const ratio = n(inputs, 'ratio')
  const volume = n(inputs, 'volume')
  const difference = n(inputs, 'difference')
  const ignoreZero = inputs.ignoreZero === true
  const tick = priceTick(bars, env.tick)
  const cells: MarkCell[] = []
  const boxes: MarkBox[] = []
  bars.forEach((bar, index) => {
    const rows = levels(bar)
    if (rows.length === 0 || tick <= 0) return
    const at = new Map(rows.map((row) => [Math.round(row.price / tick), row]))
    const low = Math.round(rows[0].price / tick)
    const high = Math.round(rows[rows.length - 1].price / tick)
    // 只走有成交的档与它上面一档：别的档两边都是 0，一定不比（最小价位再细也不按档数走）。
    const keys = new Set<number>()
    for (const key of at.keys()) {
      if (key > low) keys.add(key)
      if (key < high) keys.add(key + 1)
    }
    let buys = 0
    let sells = 0
    for (const key of [...keys].sort((a, b) => b - a)) {
      const ask = at.get(key)?.buy ?? 0
      const bid = at.get(key - 1)?.sell ?? 0
      if (Math.abs(ask - bid) <= difference) continue
      if (ignoreZero && (ask === 0 || bid === 0)) continue
      // 有一边是 0 时另一边一定大于 0（差不为 0），那一档一定有成交。
      if (ask >= volume && (bid === 0 || ask / bid > ratio)) {
        cells.push({ index, price: at.get(key)!.price, color: RATIO.buy })
        buys++
      }
      if (bid >= volume && (ask === 0 || bid / ask > ratio)) {
        cells.push({ index, price: at.get(key - 1)!.price, color: RATIO.sell })
        sells++
      }
    }
    const below = (barDelta(bar) ?? 0) >= 0
    if (below ? inputs.bottom === false : inputs.top === false) return
    boxes.push({
      index,
      price: below ? rows[0].price : rows[rows.length - 1].price,
      rows: below ? -2 : 2,
      color: below ? RATIO.buyBox : RATIO.sellBox,
      text: `${buys}x${sells}`,
      textColor: RATIO.text,
    })
  })
  return output({ cells, boxes })
}

const DAY = 86_400_000
/** 最大价位按哪一段时间的分布找（照 ATAS 的 FixedProfilePeriods；按 UTC，周从周一起；「全部」是加载了的全部柱）。 */
const PERIODS = [
  ['currentDay', 'Today'],
  ['lastDay', 'Yesterday'],
  ['currentWeek', 'This week'],
  ['lastWeek', 'Last week'],
  ['currentMonth', 'This month'],
  ['lastMonth', 'Last month'],
  ['contract', 'All'],
] as const
/** 找哪一种最大（照 ATAS MaxLevels 的 Type）。 */
const LEVEL_TYPES = [
  ['volume', 'Volume'],
  ['bid', 'Bid'],
  ['ask', 'Ask'],
  ['positiveDelta', 'Positive delta'],
  ['negativeDelta', 'Negative delta'],
  ['ticks', 'Trades'],
] as const

/** 这段时间的起止（含起不含止），按最后一根的时间算。 */
export function periodRange(time: number, period: string): [number, number] {
  const day = Math.floor(time / DAY) * DAY
  const date = new Date(day)
  const week = day - ((date.getUTCDay() + 6) % 7) * DAY
  const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
  switch (period) {
    case 'lastDay':
      return [day - DAY, day]
    case 'currentWeek':
      return [week, Infinity]
    case 'lastWeek':
      return [week - 7 * DAY, week]
    case 'currentMonth':
      return [month, Infinity]
    case 'lastMonth':
      return [Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1), month]
    case 'contract':
      return [-Infinity, Infinity]
    default:
      return [day, Infinity]
  }
}

/** 最大价位的线色（ATAS CornflowerBlue）。 */
const MAX_LEVEL = '#6495ed'

/**
 * 最大价位（照 ATAS MaxLevels.cs）：把一段时间（默认今天）的柱按价位加成一个分布，找成交量（或主动卖、主动买、正负 Delta、笔数）
 * 最大的那一档，在图的右边画一条 length 像素的线、价格轴上标出价格，线上写时间段（可加上那一档的量）。正在形成的那根也算。
 */
export function maximumLevels(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  if (bars.length === 0) return output({})
  const period = String(inputs.period)
  const type = String(inputs.type)
  const [from, to] = periodRange(bars[bars.length - 1].time, period)
  const tick = priceTick(bars, env.tick)
  const profile = new Map<number, { price: number; buy: number; sell: number; volume: number; trades: number }>()
  for (const bar of bars) {
    if (bar.time < from || bar.time >= to) continue
    for (const row of levels(bar)) {
      const key = tick > 0 ? Math.round(row.price / tick) : row.price
      const level = profile.get(key)
      if (level) {
        level.buy += row.buy
        level.sell += row.sell
        level.volume += row.volume
        level.trades += row.trades
      } else profile.set(key, { ...row })
    }
  }
  const value = (level: { buy: number; sell: number; volume: number; trades: number }) =>
    type === 'bid'
      ? level.sell
      : type === 'ask'
        ? level.buy
        : type === 'positiveDelta' || type === 'negativeDelta'
          ? level.buy - level.sell
          : type === 'ticks'
            ? level.trades
            : level.volume
  let best: { price: number; value: number } | null = null
  for (const level of profile.values()) {
    const v = value(level)
    if (!best || (type === 'negativeDelta' ? v < best.value : v > best.value)) best = { price: level.price, value: v }
  }
  if (!best) return output({})
  return output({
    edges: [
      {
        price: best.price,
        color: MAX_LEVEL,
        width: Math.max(1, n(inputs, 'lineWidth')),
        length: Math.max(1, n(inputs, 'length')),
        axis: true,
        ...(inputs.showText !== false
          ? {
              text: PERIODS.find(([id]) => id === period)?.[1] ?? '',
              textId: studyLabelId.text('maximum-levels', period),
            }
          : {}),
        ...(inputs.showValue === true ? { value: best.value } : {}),
        textOffset: n(inputs, 'textOffset'),
      },
    ],
  })
}

const days = {
  key: 'days',
  label: 'Only the last sessions (0 = all)',
  type: 'int' as const,
  default: 20,
  min: 0,
  max: 1000,
  legend: false,
}

export const CLUSTER_STUDIES: readonly StudyDef[] = [
  {
    id: 'stacked-imbalance',
    title: 'Stacked Imbalance',
    short: 'Stacked imbalance',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      { key: 'ratio', label: 'Imbalance ratio (%)', type: 'int', default: 300, min: 100, max: 100_000 },
      { key: 'range', label: 'Consecutive levels', type: 'int', default: 3, min: 1, max: 1000 },
      {
        key: 'volume',
        label: 'Min volume at imbalance level (0 = off)',
        type: 'float',
        default: 0,
        min: 0,
        max: 1e12,
        step: 1,
        legend: false,
      },
      { key: 'ignoreZero', label: 'Ignore zero values', type: 'bool', default: false },
      { key: 'tillTouch', label: 'Show until touched', type: 'bool', default: false },
      {
        key: 'length',
        label: 'Line length in bars (0 = until touched)',
        type: 'int',
        default: 10,
        min: 0,
        max: 10_000,
        legend: false,
      },
      { key: 'lineWidth', label: 'Line width', type: 'int', default: 10, min: 1, max: 100, legend: false },
      days,
    ],
    compute: stackedImbalance,
  },
  {
    id: 'unfinished-auction',
    title: 'Unfinished Auction',
    short: 'Unfinished auction',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      {
        key: 'bidFilter',
        label: 'Min bid at lowest price (0 = off)',
        type: 'float',
        default: 0,
        min: 0,
        max: 1e12,
        step: 1,
        legend: false,
      },
      {
        key: 'askFilter',
        label: 'Min ask at highest price (0 = off)',
        type: 'float',
        default: 0,
        min: 0,
        max: 1e12,
        step: 1,
        legend: false,
      },
      { key: 'lineWidth', label: 'Line width', type: 'int', default: 10, min: 1, max: 100, legend: false },
      days,
    ],
    compute: unfinishedAuction,
  },
  {
    id: 'exhaustion',
    title: 'Exhaustion',
    short: 'Exhaustion',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      {
        key: 'mode',
        label: 'Calculate by',
        type: 'enum',
        default: 'bidAndAsk',
        options: [
          ['bidAndAsk', 'Bid and Ask'],
          ['bid', 'Bid (from lowest price up)'],
          ['ask', 'Ask (from highest price down)'],
          ['volume', 'Volume (both ends)'],
        ],
        legend: false,
      },
      { key: 'amount', label: 'Consecutive levels', type: 'int', default: 5, min: 2, max: 100 },
      { key: 'cells', label: 'Paint cells', type: 'bool', default: true },
    ],
    compute: exhaustion,
  },
  {
    id: 'imbalance-ratio',
    title: 'Imbalance Ratio',
    short: 'Imbalance ratio',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      { key: 'ratio', label: 'Imbalance multiple', type: 'int', default: 4, min: 1, max: 10_000 },
      {
        key: 'volume',
        label: 'Min volume at imbalance level (0 = off)',
        type: 'float',
        default: 0,
        min: 0,
        max: 1e12,
        step: 1,
        legend: false,
      },
      {
        key: 'difference',
        label: 'Min difference between sides (smaller gaps are ignored)',
        type: 'float',
        default: 0,
        min: 0,
        max: 1e12,
        step: 1,
        legend: false,
      },
      { key: 'ignoreZero', label: 'Ignore zero values', type: 'bool', default: false },
      { key: 'top', label: 'Show upper box (bars with Delta < 0)', type: 'bool', default: true },
      { key: 'bottom', label: 'Show lower box (bars with Delta ≥ 0)', type: 'bool', default: true },
    ],
    compute: imbalanceRatio,
  },
  {
    id: 'maximum-levels',
    title: 'Maximum Levels',
    short: 'Maximum levels',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      { key: 'period', label: 'Period', type: 'enum', default: 'currentDay', options: PERIODS },
      { key: 'type', label: 'Find the largest by', type: 'enum', default: 'volume', options: LEVEL_TYPES },
      { key: 'length', label: 'Line length (px)', type: 'int', default: 300, min: 1, max: 10_000, legend: false },
      { key: 'lineWidth', label: 'Line width', type: 'int', default: 2, min: 1, max: 100, legend: false },
      { key: 'showText', label: 'Show period on line', type: 'bool', default: true },
      { key: 'showValue', label: 'Show volume on line', type: 'bool', default: false },
      {
        key: 'textOffset',
        label: 'Text offset from right (px)',
        type: 'int',
        default: 0,
        min: 0,
        max: 10_000,
        legend: false,
      },
    ],
    compute: maximumLevels,
  },
]
