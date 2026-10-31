// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'
import { lookBack } from './order-flow'
import { periodKey, valueArea } from './profile'
import { emptyOutput, type Series, type StudyDef, type StudyEnv, type StudyInputs, type StudyOutput } from './types'

// 动态价位（照 ATAS 的 Technical/DynamicLevels.cs，2026-10-26 读；那个仓库没有许可证，只照算法、默认值与选项，自己写）：
// 每个时段（小时、4 小时、日、周、月或全部；按 UTC 切，4 小时是 UTC 整 4 小时，同成交量分布的时段）从第一根起把每根柱的价位明细累加起来，每根柱上画到这根为止的 POC 与价值区上下沿，
// 线随时间移动。POC 是按所选的数（成交量、Delta、Bid、Ask、笔数）绝对值最大的那个价位：ATAS 每根柱从高价往低价加，加完一个价位
// 时它的绝对值超过当前最大值才换（一样大不换，先到的留着）。价值区不管选什么都按成交量算，比例默认 70%（ATAS 平台设置的默认），
// 算法与成交量分布同一份（profile.ts 的 valueArea；POC 并列时取价格最低的那行，ATAS 取先到的，只在两个价位成交量完全一样时不同）。
// 没做的：TPO 与时间两种算法、最小值过滤、POC 换位时的数字标签、告警。

const COLORS = {
  /** ATAS：POC 橙色 2px、阶梯线（VisualMode.Square）。 */
  poc: '#ffa500',
  /** ATAS：价值区上下沿是跌色的 3/4（含透明度），2px；区间底色是同一个颜色 90% 透明。 */
  area: 'rgba(191,67,67,0.75)',
  fill: 'rgba(191,67,67,0.1)',
}

const TYPES = [
  ['volume', 'Volume'],
  ['delta', 'Delta'],
  ['bid', 'Bid (sells)'],
  ['ask', 'Ask (buys)'],
  ['ticks', 'Ticks'],
] as const

const PERIODS = [
  ['h1', 'Hourly'],
  ['h4', 'Every 4 hours'],
  ['day', 'Daily'],
  ['week', 'Weekly'],
  ['month', 'Monthly'],
  ['all', 'All'],
] as const

type Level = { price: number; volume: number; value: number }

/** 一个价位上按所选算法加的数（Bid 是在买价上成交的主动卖，Ask 是在卖价上成交的主动买，同 ATAS）。 */
function amount(type: unknown, levels: Float64Array, at: number): number {
  const { volume, trades, buyVolume, sellVolume } = PRICE_VOLUME
  switch (type) {
    case 'delta':
      return levels[at + buyVolume] - levels[at + sellVolume]
    case 'bid':
      return levels[at + sellVolume]
    case 'ask':
      return levels[at + buyVolume]
    case 'ticks':
      return levels[at + trades]
    default:
      return levels[at + volume]
  }
}

export function dynamicLevels(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const poc: Series = bars.map(() => null)
  const high: Series = bars.map(() => null)
  const low: Series = bars.map(() => null)
  const share = (Number(inputs.area) || 70) / 100
  const period = String(inputs.period)
  const key = (bar: Bar) => (period === 'all' ? 0 : periodKey(bar.time, period, 0))
  // 价位按最小价位取整成整数作键（没有最小价位时直接用价格）；sorted 是价格升序的价位，算价值区用。
  const id = (price: number) => (env.tick > 0 ? Math.round(price / env.tick) : price)
  let levels = new Map<number, Level>()
  let sorted: Level[] = []
  let max = 0
  let pocPrice = 0
  const start = lookBack(bars, Number(inputs.days) || 0)
  for (let index = start; index < bars.length; index++) {
    if (index > start && key(bars[index]) !== key(bars[index - 1])) {
      levels = new Map()
      sorted = []
      max = 0
      pocPrice = 0
    }
    const rows = bars[index].priceVolumes
    let added = false
    // 价位明细是价格升序，ATAS 从高价往低价加：倒着走。
    for (let at = (rows?.length ?? 0) - PRICE_VOLUME.stride; rows && at >= 0; at -= PRICE_VOLUME.stride) {
      const price = rows[at]
      let level = levels.get(id(price))
      if (!level) {
        level = { price, volume: 0, value: 0 }
        levels.set(id(price), level)
        added = true
      }
      level.volume += rows[at + PRICE_VOLUME.volume]
      level.value += amount(inputs.type, rows, at)
      if (Math.abs(level.value) > max) {
        max = Math.abs(level.value)
        pocPrice = level.price
      }
    }
    if (added) sorted = [...levels.values()].sort((a, b) => a.price - b.price)
    if (max > 0) poc[index] = pocPrice
    const area = valueArea(
      sorted.map((level) => level.volume),
      share,
    )
    if (area) {
      high[index] = sorted[area.high].price
      low[index] = sorted[area.low].price
    }
  }
  return {
    ...emptyOutput(),
    plots: [
      { key: 'poc', title: 'POC', kind: 'step', values: poc, color: COLORS.poc, width: 2 },
      { key: 'vah', title: 'VAH', kind: 'line', values: high, color: COLORS.area, width: 2 },
      { key: 'val', title: 'VAL', kind: 'line', values: low, color: COLORS.area, width: 2 },
    ],
    bands: [{ upper: 'vah', lower: 'val', color: COLORS.fill }],
  }
}

export const DYNAMIC_LEVELS: StudyDef = {
  id: 'dynamic-levels',
  title: 'Dynamic Levels',
  short: 'Dynamic Levels',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    { key: 'type', label: 'Algorithm', type: 'enum', default: 'volume', options: TYPES },
    { key: 'period', label: 'Period', type: 'enum', default: 'day', options: PERIODS },
    { key: 'area', label: 'Value area (%)', type: 'int', default: 70, min: 1, max: 100, legend: false },
    { key: 'days', label: 'Recent days only (0 = all)', type: 'int', default: 20, min: 0, max: 1000, legend: false },
  ],
  compute: dynamicLevels,
}
