// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'
import { emptyOutput, type MarkBubble, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 大单（照 ATAS Big Trades，帮助 72000602332，2026-10-26 读）：量在 [最小量, 最大量] 之内的成交画成气泡，画在成交价，
// 买方涨色、卖方跌色，气泡大小随量变。
// 数据：图表包的柱上没有单笔成交，只有每根柱每个价位的成交（价位明细：成交量、笔数、主动买量、主动卖量）。所以「一笔」在这里是
// 「一根柱里一个价位上的一边」，不是交易所的一笔成交：
// - separate（分开，ATAS 的 Separate）：每个价位的主动买、主动卖各算一个，各画各的气泡；
// - cumulative（合并，ATAS 的 Cumulative）：每个价位买卖合在一起（含方向不明的量）算一个，颜色看哪边多（相等不画）。
// 柱是逐笔建的、一根柱只有几笔时（如笔数图），这两种就接近真正的单笔。自动过滤（Strong/Medium/Weak）、Zones、时间过滤、告警还没做。
// 自动门槛（最小量给 0，#1132）：每根柱按固定窗口算——这根和它之前一共 autoWindow 根里全部候选平均量的 5 倍。原来按已加载的全部历史算，
// 往回加载历史时门槛会跳、最近一段的气泡跟着变；按窗口算以后，补多少历史最近一段都不变。
// 窗口默认 20 根。依据：ATAS 帮助页（Big Trades，72000602332，2026-11-15 读）只写 Auto Filter「按品种和市场活跃度自动选门槛」、
// 有 Strong / Medium / Weak 三档，没写按多长的窗口、怎么算，ATAS 的取法待核对；先照本仓库同类的放量检测（成交量异动 volume-spike.ts
// 的均量窗口默认 20 根，出处 OpenMarket wrun 示例库）取 20。

const UP = '#5bd36b'
const DOWN = '#ff5a5a'
/** 最小量给 0 时的自动门槛：窗口里全部候选平均量的 5 倍（倍数跟 Order Flow 图型、磁带的大单一样）。 */
const AUTO_MULTIPLE = 5
/** 自动门槛的窗口默认几根（依据见文件头：照 volume-spike 的均量窗口，ATAS 的取法待核对）。 */
const AUTO_WINDOW = 20

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0
const color = (inputs: StudyInputs, key: string, fallback: string) =>
  typeof inputs[key] === 'string' ? (inputs[key] as string) : fallback

type Candidate = { index: number; price: number; volume: number; side: 1 | -1 }

function candidates(bars: readonly Bar[], mode: string): Candidate[] {
  const out: Candidate[] = []
  bars.forEach((bar: Bar, index) => {
    const rows = bar.priceVolumes
    if (!rows) return
    for (let at = 0; at < rows.length; at += PRICE_VOLUME.stride) {
      const price = rows[at + PRICE_VOLUME.price]
      const buy = rows[at + PRICE_VOLUME.buyVolume]
      const sell = rows[at + PRICE_VOLUME.sellVolume]
      if (mode === 'cumulative') {
        if (buy !== sell) out.push({ index, price, volume: rows[at + PRICE_VOLUME.volume], side: buy > sell ? 1 : -1 })
        continue
      }
      if (buy > 0) out.push({ index, price, volume: buy, side: 1 })
      if (sell > 0) out.push({ index, price, volume: sell, side: -1 })
    }
  })
  return out
}

/**
 * 每根柱的门槛：给了最小量就是它；0 是自动，这根和它之前一共 window 根里全部候选平均量的 AUTO_MULTIPLE 倍。
 * 每根直接把窗口里的量加一遍（不用滚动加减）：补了历史以后同一根的窗口内容一样，加的先后也一样，门槛分毫不差。
 */
function thresholds(bars: readonly Bar[], list: readonly Candidate[], given: number, window: number): Float64Array {
  const out = new Float64Array(bars.length)
  if (given > 0) return out.fill(given)
  const sums = new Float64Array(bars.length)
  const counts = new Float64Array(bars.length)
  for (const item of list) {
    sums[item.index] += item.volume
    counts[item.index] += 1
  }
  for (let index = 0; index < bars.length; index++) {
    let sum = 0
    let count = 0
    for (let k = Math.max(0, index - window + 1); k <= index; k++) {
      sum += sums[k]
      count += counts[k]
    }
    out[index] = count > 0 ? (sum / count) * AUTO_MULTIPLE : Infinity
  }
  return out
}

/**
 * 大单：候选量 ≥ 这根柱的门槛（thresholds）且（最大量为 0 或 ≤ 最大量）的画气泡。
 * 直径从 minSize 到 maxSize，随量的平方根变：量到门槛是 minSize，到最大量（最大量为 0 时用留下的里最大的那个）是 maxSize。
 */
export function bigTrades(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const separate = inputs.mode !== 'cumulative'
  const list = candidates(bars, String(inputs.mode))
  if (list.length === 0) return emptyOutput()
  const window = Math.max(1, Math.round(n(inputs, 'autoWindow')) || AUTO_WINDOW)
  const minOf = thresholds(bars, list, n(inputs, 'minVolume'), window)
  const max = n(inputs, 'maxVolume')
  const kept = list.filter((item) => item.volume >= minOf[item.index] && (max <= 0 || item.volume <= max))
  const floor = kept.reduce((least, item) => Math.min(least, minOf[item.index]), Infinity)
  const top = max > 0 ? max : kept.reduce((most, item) => Math.max(most, item.volume), floor)
  const small = n(inputs, 'minSize')
  const large = Math.max(small, n(inputs, 'maxSize'))
  const labels = inputs.labels !== false
  const buy = color(inputs, 'buyColor', UP)
  const sell = color(inputs, 'sellColor', DOWN)
  const bubbles: MarkBubble[] = kept.map((item) => {
    const min = minOf[item.index]
    const ratio = top > min ? Math.min(1, (item.volume - min) / (top - min)) : 1
    return {
      index: item.index,
      price: item.price,
      color: item.side > 0 ? buy : sell,
      size: small + (large - small) * Math.sqrt(ratio),
      ...(labels ? { value: item.volume } : {}),
      // 分开时同一价位可能买卖各一个：卖左买右错开，免得一样大的两个完全重叠、只看得到一边。
      ...(separate ? { shift: item.side } : {}),
    }
  })
  return { ...emptyOutput(), marks: { bubbles } }
}

export const BIG_TRADES: StudyDef = {
  id: 'big-trades',
  title: 'Big Trades',
  short: 'Big Trades',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    {
      key: 'mode',
      label: 'Type',
      type: 'enum',
      default: 'separate',
      options: [
        ['separate', 'Separate (buys and sells apart)'],
        ['cumulative', 'Cumulative (buys and sells together)'],
      ],
    },
    {
      key: 'minVolume',
      label: 'Min volume (0 = auto, 5 × window average)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 1,
      zero: 'auto',
    },
    {
      key: 'maxVolume',
      label: 'Max volume (0 = no limit)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 1,
      zero: 'unlimited',
    },
    {
      key: 'autoWindow',
      label: 'Auto threshold window (bars)',
      type: 'int',
      default: AUTO_WINDOW,
      min: 1,
      max: 5000,
      legend: false,
    },
    { key: 'minSize', label: 'Min bubble size', type: 'int', default: 12, min: 4, max: 200, legend: false },
    { key: 'maxSize', label: 'Max bubble size', type: 'int', default: 40, min: 4, max: 200, legend: false },
    { key: 'labels', label: 'Show volume in bubbles', type: 'bool', default: true, legend: false },
    { key: 'buyColor', label: 'Buy color', type: 'color', default: UP, legend: false },
    { key: 'sellColor', label: 'Sell color', type: 'color', default: DOWN, legend: false },
  ],
  compute: bigTrades,
}
