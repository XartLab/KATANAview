// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'
import { barDelta, priceTick, sides, tradeCount } from './order-flow'
import { emptyOutput, type StudyDef, type StudyEnv, type StudyInput, type StudyInputs, type StudyOutput } from './types'

// K 线形态（照 ATAS 开源的 Technical/BarsPattern.cs，2026-10-26 读；只照算法、默认值与界面选项，没有搬代码）：
// 开着的条件全满足的柱，在主图上涂色（ATAS 的 PaintBars，默认蓝色）；什么也没开时每根都满足（ATAS 同）。
// 条件：成交量上下限、比前 N 根的量之和大、比前 N 根的量均线大；主动买（Ask）、主动卖（Bid）、Delta 的上下限；笔数上下限；
// 方向（阳、阴、十字）；最大量价位在上影线、下影线还是实体；整根高度、实体高度、较长影线高度的上下限（都按最小价位数）。
// 与 ATAS 不同的地方（ATAS 的不一致，这里统一；柱上缺这项数据时这根不满足，不编数）：
//   1. 高度类条件一律按图表的最小价位算（ATAS 的整根、实体用图表的步长，影线用品种的最小价位，两者不同时对不上）；
//   2. 「比前 N 根量均线大」前面不够 N 根时不满足（ATAS 照样除以 N，开头几根的均线被稀释、更容易满足；「比前 N 根量之和大」同理）；
//   3. 最大量价位有并列时取最低的那一档（ATAS 的 MaxVolumePriceInfo 并列怎么取没写）。
// 没做：按金额（货币）给的量与 Delta 阈值、告警。ATAS 把主动买卖与 Delta 的上下限放在 DepthMarket 组里，它们读的是柱的主动买卖（已做），
// 不是真正的盘口深度。

/** 涂色默认蓝（ATAS 默认 Blue，这里用 KATANA 系列色板的蓝）。 */
const BLUE = '#3c86d8'

/** 浮点误差：价差除以最小价位后的比较留一点余地，整数格的边界上不被舍入误差挤出去。 */
const EPS = 1e-9

/**
 * 价差是几格：大价格减小价格再除以小价位，误差会到 1e-8 格（100000.01 到 100000.07、价位 0.01 算出 6.0000000012），
 * 比 EPS 大，恰在边界的柱会被挤出去；按百万分之一格取整，舍掉这层误差，不足一格的真实差别照样保留。
 */
const ticks = (span: number, tick: number) => Math.round((span / tick) * 1e6) / 1e6

type Pair = { key: string; label: string; float?: boolean }

const DIRECTIONS = [
  ['off', 'Any'],
  ['bull', 'Bullish (close > open)'],
  ['bear', 'Bearish (close < open)'],
  ['dodge', 'Doji (close = open)'],
] as const

const LOCATIONS = [
  ['off', 'Any'],
  ['upper', 'Upper wick'],
  ['lower', 'Lower wick'],
  ['body', 'Body'],
] as const

/** 一个可开关的数值条件：`<key>On` 开关加 `<key>` 数值，都不进图例。 */
const condition = (key: string, label: string, value: number, float = false, min = 0): StudyInput[] => [
  { key: `${key}On`, label, type: 'bool', default: false, legend: false },
  float
    ? { key, label: `${label} (value)`, type: 'float', default: value, min, max: 1e12, legend: false }
    : { key, label: `${label} (value)`, type: 'int', default: value, min, max: 1e9, legend: false },
]

const CONDITIONS: Pair[] = [
  { key: 'minVolume', label: 'Min volume', float: true },
  { key: 'maxVolume', label: 'Max volume', float: true },
  { key: 'minBuy', label: 'Min buy volume (Ask)', float: true },
  { key: 'maxBuy', label: 'Max buy volume (Ask)', float: true },
  { key: 'minSell', label: 'Min sell volume (Bid)', float: true },
  { key: 'maxSell', label: 'Max sell volume (Bid)', float: true },
  { key: 'minDelta', label: 'Min Delta', float: true },
  { key: 'maxDelta', label: 'Max Delta', float: true },
  { key: 'minTrades', label: 'Min trades' },
  { key: 'maxTrades', label: 'Max trades' },
  { key: 'minHeight', label: 'Min bar height (ticks)', float: true },
  { key: 'maxHeight', label: 'Max bar height (ticks)', float: true },
  { key: 'minBody', label: 'Min body height (ticks)', float: true },
  { key: 'maxBody', label: 'Max body height (ticks)', float: true },
  { key: 'minWick', label: 'Min longer wick height (ticks)', float: true },
  { key: 'maxWick', label: 'Max longer wick height (ticks)', float: true },
]

const on = (inputs: StudyInputs, key: string) => inputs[`${key}On`] === true
const num = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

/** 要从逐笔建的柱才有的条件：主动买、主动卖、Delta（要主动买卖）、笔数（要价位明细）。 */
const TRADE_KEYS = ['minBuy', 'maxBuy', 'minSell', 'maxSell', 'minDelta', 'maxDelta', 'minTrades', 'maxTrades']

/**
 * 要不要逐笔建柱（#1156）：开了主动买 / 主动卖 / Delta / 笔数任一条件，或最大量价位的位置条件（要价位明细）才要。
 * 成交量、前 N 根之和与均线、方向、高度只用 OHLCV，普通 K 线就够，不把时间图切成逐笔建柱。
 */
const needsTradesFor = (inputs: StudyInputs): 'trades' | undefined =>
  TRADE_KEYS.some((key) => on(inputs, key)) || (inputs.location !== undefined && inputs.location !== 'off')
    ? 'trades'
    : undefined

/** 价位明细里成交量最大的那一档的价位（并列取最低）；没有价位明细或没成交是 null。 */
function maxVolumePrice(bar: Bar): number | null {
  const rows = bar.priceVolumes
  if (!rows || rows.length === 0) return null
  let best = -1
  let price: number | null = null
  for (let at = 0; at < rows.length; at += PRICE_VOLUME.stride) {
    const volume = rows[at + PRICE_VOLUME.volume]
    if (volume > best) {
      best = volume
      price = rows[at + PRICE_VOLUME.price]
    }
  }
  return price
}

/** 前 count 根（不含这根）的成交量之和；前面不够 count 根是 null。 */
function previousVolume(bars: readonly Bar[], index: number, count: number): number | null {
  if (index < count) return null
  let sum = 0
  for (let k = index - count; k < index; k++) sum += bars[k].volume
  return sum
}

/**
 * 每根柱：开着的条件逐个比，全满足就涂色。条件需要的数柱上没有（没有主动买卖、没有价位明细、最小价位不知道）时，这根不满足。
 * 数值上下限都含边界（ATAS：小于下限、大于上限才被拒）；比前几根的量是严格大于。
 */
export function barsPattern(bars: readonly Bar[], inputs: StudyInputs, env?: StudyEnv): StudyOutput {
  const tick = priceTick(bars, env?.tick ?? 0)
  const direction = String(inputs.direction)
  const location = String(inputs.location)
  const sumOn = on(inputs, 'moreThanSum')
  const smaOn = on(inputs, 'moreThanSma')
  const sumCount = Math.max(1, num(inputs, 'moreThanSum'))
  const smaCount = Math.max(1, num(inputs, 'moreThanSma'))
  const color = String(inputs.color)
  const heightOn = ['minHeight', 'maxHeight', 'minBody', 'maxBody', 'minWick', 'maxWick'].some((key) => on(inputs, key))

  /** 下限（min）或上限（max）条件：没开是通过；开了而这个数没有是不通过。 */
  const within = (value: number | null, min: string, max: string) => {
    if (!on(inputs, min) && !on(inputs, max)) return true
    if (value === null) return false
    if (on(inputs, min) && value < num(inputs, min) - EPS) return false
    if (on(inputs, max) && value > num(inputs, max) + EPS) return false
    return true
  }

  const barColors: (string | null)[] = bars.map((bar, index) => {
    const split = sides(bar)
    const top = Math.max(bar.open, bar.close)
    const bottom = Math.min(bar.open, bar.close)
    if (!within(bar.volume, 'minVolume', 'maxVolume')) return null
    if (sumOn) {
      const sum = previousVolume(bars, index, sumCount)
      if (sum === null || bar.volume <= sum) return null
    }
    if (smaOn) {
      const sum = previousVolume(bars, index, smaCount)
      if (sum === null || bar.volume <= sum / smaCount) return null
    }
    if (!within(split ? split[0] : null, 'minBuy', 'maxBuy')) return null
    if (!within(split ? split[1] : null, 'minSell', 'maxSell')) return null
    if (!within(barDelta(bar), 'minDelta', 'maxDelta')) return null
    if (!within(tradeCount(bar), 'minTrades', 'maxTrades')) return null
    if (direction === 'bull' && !(bar.open < bar.close)) return null
    if (direction === 'bear' && !(bar.open > bar.close)) return null
    if (direction === 'dodge' && bar.open !== bar.close) return null
    if (location !== 'off') {
      const price = maxVolumePrice(bar)
      if (price === null) return null
      if (location === 'body' && (price < bottom || price > top)) return null
      if (location === 'upper' && price <= top) return null
      if (location === 'lower' && price >= bottom) return null
    }
    if (heightOn) {
      if (tick <= 0) return null
      if (!within(ticks(bar.high - bar.low, tick), 'minHeight', 'maxHeight')) return null
      if (!within(ticks(top - bottom, tick), 'minBody', 'maxBody')) return null
      if (!within(ticks(Math.max(bar.high - top, bottom - bar.low), tick), 'minWick', 'maxWick')) return null
    }
    return color
  })
  return { ...emptyOutput(), marks: { barColors } }
}

export const BARS_PATTERN: StudyDef = {
  id: 'bars-pattern',
  title: 'Bars Pattern',
  short: 'Bars Pattern',
  overlay: true,
  precision: null,
  needs: needsTradesFor,
  inputs: [
    ...CONDITIONS.slice(0, 2).flatMap((item) => condition(item.key, item.label, 0, true)),
    ...condition('moreThanSum', 'Volume above sum of previous N bars (N)', 5),
    ...condition('moreThanSma', 'Volume above average of previous N bars (N)', 5),
    ...CONDITIONS.slice(2, 8).flatMap((item) => condition(item.key, item.label, 0, true, -1e12)),
    ...CONDITIONS.slice(8, 10).flatMap((item) => condition(item.key, item.label, 0)),
    { key: 'direction', label: 'Direction', type: 'enum', default: 'off', options: DIRECTIONS, legend: false },
    { key: 'location', label: 'Max volume level in', type: 'enum', default: 'off', options: LOCATIONS, legend: false },
    ...CONDITIONS.slice(10).flatMap((item) => condition(item.key, item.label, 0, true)),
    {
      key: 'color',
      label: 'Paint (with no condition on, every bar is painted)',
      type: 'color',
      default: BLUE,
      legend: false,
    },
  ],
  compute: barsPattern,
}
