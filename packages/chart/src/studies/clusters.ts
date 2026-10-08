import type { Bar } from '../model/types'
import { levels, lookBack, touchAfter } from './order-flow'
import { emptyOutput, type MarkCell, type MarkDot, type MarkLine, type StudyDef, type StudyEnv, type StudyInputs, type StudyOutput } from './types'

// 足迹与价位一类的主图标注指标（照 ATAS 开源的 Technical/StackedImbalance.cs、UnfinishedAuction.cs、Exhaustion.cs，2026-10-09 读）。
// 都按逐笔建的柱上的价位明细算，结果画成主图上的水平线、价位格子与小块（StudyOutput.marks）。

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
      if (i < flags.length && flags[i]) { count++; continue }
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
const AUCTION = { highLine: 'rgba(220,20,60,0.59)', lowLine: 'rgba(0,255,255,0.59)', high: 'rgba(255,0,0,0.59)', low: 'rgba(0,0,255,0.59)' }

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
const EXHAUSTION = { top: 'rgba(128,0,0,0.3)', bottom: 'rgba(0,255,0,0.3)', topCell: 'rgba(255,0,0,0.45)', bottomCell: 'rgba(0,128,0,0.45)' }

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
  const climb = (rows: ReturnType<typeof levels>, fromTop: boolean, value: (row: ReturnType<typeof levels>[number]) => number) => {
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
      if (inputs.cells !== false) cells.push({ index, price: row.price, color: top ? EXHAUSTION.topCell : EXHAUSTION.bottomCell, side })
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
    if (mode === 'bid' || mode === 'bidAndAsk') { const bottom = climb(rows, false, (row) => row.sell); if (bottom) mark(index, bottom, false, 'bid') }
    if (mode === 'ask' || mode === 'bidAndAsk') { const top = climb(rows, true, (row) => row.buy); if (top) mark(index, top, true, 'ask') }
  })
  return output({ cells, dots })
}

const days = { key: 'days', label: '只算最近几个会话（0 是全部）', type: 'int' as const, default: 20, min: 0, max: 1000, legend: false }

export const CLUSTER_STUDIES: readonly StudyDef[] = [
  {
    id: 'stacked-imbalance', title: '堆叠失衡（Stacked Imbalance）', short: '堆叠失衡', overlay: true, precision: null, needs: 'trades',
    inputs: [
      { key: 'ratio', label: '失衡比例（%）', type: 'int', default: 300, min: 100, max: 100_000 },
      { key: 'range', label: '连着几档', type: 'int', default: 3, min: 1, max: 1000 },
      { key: 'volume', label: '失衡那一档至少多少量（0 不限）', type: 'float', default: 0, min: 0, max: 1e12, step: 1, legend: false },
      { key: 'ignoreZero', label: '忽略零值', type: 'bool', default: false },
      { key: 'tillTouch', label: '画到被价格碰到', type: 'bool', default: false },
      { key: 'length', label: '线往右画几根（0 是画到被碰到）', type: 'int', default: 10, min: 0, max: 10_000, legend: false },
      { key: 'lineWidth', label: '线宽', type: 'int', default: 10, min: 1, max: 100, legend: false },
      days,
    ],
    compute: stackedImbalance,
  },
  {
    id: 'unfinished-auction', title: '未完成拍卖（Unfinished Auction）', short: '未完成拍卖', overlay: true, precision: null, needs: 'trades',
    inputs: [
      { key: 'bidFilter', label: '最低价那档主动卖至少（0 不限）', type: 'float', default: 0, min: 0, max: 1e12, step: 1, legend: false },
      { key: 'askFilter', label: '最高价那档主动买至少（0 不限）', type: 'float', default: 0, min: 0, max: 1e12, step: 1, legend: false },
      { key: 'lineWidth', label: '线宽', type: 'int', default: 10, min: 1, max: 100, legend: false },
      days,
    ],
    compute: unfinishedAuction,
  },
  {
    id: 'exhaustion', title: '衰竭（Exhaustion）', short: '衰竭', overlay: true, precision: null, needs: 'trades',
    inputs: [
      { key: 'mode', label: '按什么算', type: 'enum', default: 'bidAndAsk', options: [['bidAndAsk', 'Bid 与 Ask'], ['bid', 'Bid（从最低价往上）'], ['ask', 'Ask（从最高价往下）'], ['volume', '成交量（两头）']], legend: false },
      { key: 'amount', label: '连着几档', type: 'int', default: 5, min: 2, max: 100 },
      { key: 'cells', label: '涂格子', type: 'bool', default: true },
    ],
    compute: exhaustion,
  },
]
