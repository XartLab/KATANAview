// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { periodKey, pocIndex, profileRows, valueArea } from './profile'
import {
  emptyOutput,
  type MarkProfile,
  type StudyDef,
  type StudyEnv,
  type StudyInput,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 成交量分布（Volume Profile）：按看得见的柱（照 TradingView 的 Visible Range Volume Profile）与按时段（照 ATAS Volume profile
// 的 Profile 模式、TradingView 的 Session Volume Profile）两种。都按逐笔建的柱上的价位明细算（跟足迹、集群统计同一份数），
// 价值区照 ATAS 的算法（studies/profile.ts）。

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

/** TradingView 成交量分布的默认配色：买（Up）蓝、卖（Down）黄，价值区外 76% 透明、价值区里 30% 透明；POC 红线 2px。 */
const UP = [21, 146, 230]
const DOWN = [251, 193, 35]
const rgba = ([r, g, b]: number[], alpha: number) => `rgba(${r},${g},${b},${alpha})`
const OUTSIDE = 0.24
const INSIDE = 0.7
const POC = '#ff0000'
const VALUE_AREA_LINE = rgba(UP, 1)

/** 一行分几段画、各段什么颜色（价值区外、价值区里）。 */
const SEGMENTS: Record<string, { colors: string[]; areaColors: string[] }> = {
  upDown: { colors: [rgba(UP, OUTSIDE), rgba(DOWN, OUTSIDE)], areaColors: [rgba(UP, INSIDE), rgba(DOWN, INSIDE)] },
  total: { colors: [rgba(UP, OUTSIDE)], areaColors: [rgba(UP, INSIDE)] },
  delta: { colors: [rgba(UP, OUTSIDE), rgba(DOWN, OUTSIDE)], areaColors: [rgba(UP, INSIDE), rgba(DOWN, INSIDE)] },
  trades: { colors: [rgba(UP, OUTSIDE)], areaColors: [rgba(UP, INSIDE)] },
}

/**
 * 一行几个最小价位：rows 模式把这一段的最高最低价分成 size 行（向上取整，照 TradingView 的 Number Of Rows），
 * ticks 模式每行 size 个最小价位（Ticks Per Row）。
 */
export function rowGroup(
  bars: readonly Bar[],
  from: number,
  to: number,
  tick: number,
  layout: string,
  size: number,
): number {
  if (layout === 'ticks') return Math.max(1, Math.round(size))
  let high = -Infinity
  let low = Infinity
  for (let index = from; index <= to; index++) {
    high = Math.max(high, bars[index].high)
    low = Math.min(low, bars[index].low)
  }
  if (!(high >= low)) return 1
  return Math.max(1, Math.ceil(Math.round((high - low) / tick + 1) / Math.max(1, Math.round(size))))
}

/** 一行的几段：买卖（主动买、主动卖）、总量、Delta（正的画在第一段、负的画在第二段）、笔数。 */
function values(mode: string, buy: number, sell: number, volume: number, trades: number): number[] {
  switch (mode) {
    case 'total':
      return [volume]
    case 'delta':
      return [Math.max(0, buy - sell), Math.max(0, sell - buy)]
    case 'trades':
      return [trades]
    default:
      return [buy, sell]
  }
}

/** bars[from..to] 的一个分布；框是 box（序号，null 到图边）。没有价位明细时 null。 */
export function profileOf(
  bars: readonly Bar[],
  from: number,
  to: number,
  box: [number | null, number | null],
  inputs: StudyInputs,
  tick: number,
  placement: 'left' | 'right',
): MarkProfile | null {
  if (!(tick > 0) || to < from) return null
  const group = rowGroup(bars, from, to, tick, String(inputs.layout), n(inputs, 'rows'))
  const rows = profileRows(bars, from, to, tick, group)
  if (rows.price.length === 0) return null
  const mode = String(inputs.volume)
  const poc = pocIndex(rows.volume)
  const area = valueArea(rows.volume, n(inputs, 'valueArea') / 100)
  const segments = SEGMENTS[mode] ?? SEGMENTS.upDown
  return {
    from: box[0],
    to: box[1],
    step: group * tick,
    tick,
    rows: Array.from(rows.price, (price, index) => ({
      price,
      values: values(mode, rows.buy[index], rows.sell[index], rows.volume[index], rows.trades[index]),
    })),
    colors: segments.colors,
    areaColors: segments.areaColors,
    width: n(inputs, 'width') / 100,
    placement,
    poc:
      inputs.poc === false || poc < 0
        ? null
        : { price: rows.price[poc], color: POC, width: 2, extend: inputs.extendPoc === true },
    valueArea: area && {
      low: rows.price[area.low],
      high: rows.price[area.high],
      color: inputs.valueAreaLines === true ? VALUE_AREA_LINE : null,
      extendHigh: inputs.extendValueArea === true,
      extendLow: inputs.extendValueArea === true,
    },
  }
}

/** 可见范围的成交量分布：看得见的柱合成一个分布，画在图的右边（框是整张图）。 */
export function visibleProfile(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const visible = env.visible
  if (!visible) return emptyOutput()
  const profile = profileOf(
    bars,
    visible.from,
    visible.to,
    [null, null],
    inputs,
    env.tick,
    inputs.placement === 'left' ? 'left' : 'right',
  )
  return { ...emptyOutput(), marks: { profiles: profile ? [profile] : [] } }
}

/** 时段（照 ATAS 的 External Period）：分钟、小时按 UTC 整点切；日按 UTC 日（可自定开始的整点）；周从周一起；月从 1 号起。 */
const PERIODS = [
  ['m1', 'M1'],
  ['m5', 'M5'],
  ['m15', 'M15'],
  ['m30', 'M30'],
  ['h1', '1 小时'],
  ['h2', '2 小时'],
  ['h4', '4 小时'],
  ['h6', '6 小时'],
  ['day', '日'],
  ['week', '周'],
  ['month', '月'],
] as const

/** 按时段的成交量分布：每个时段一个分布，框是这个时段的柱，从时段开始那根往右画。只画最近 count 个时段（0 是全部）。 */
export function periodProfiles(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const period = String(inputs.period)
  const start = n(inputs, 'sessionStart')
  const ranges: [number, number][] = []
  bars.forEach((bar, index) => {
    const key = periodKey(bar.time, period, start)
    if (index > 0 && key === periodKey(bars[index - 1].time, period, start)) ranges[ranges.length - 1][1] = index
    else ranges.push([index, index])
  })
  const count = n(inputs, 'count')
  const profiles: MarkProfile[] = []
  for (const [from, to] of count > 0 ? ranges.slice(-count) : ranges) {
    const profile = profileOf(
      bars,
      from,
      to,
      [from, to],
      inputs,
      env.tick,
      inputs.placement === 'right' ? 'right' : 'left',
    )
    if (profile) profiles.push(profile)
  }
  return { ...emptyOutput(), marks: { profiles } }
}

/** 两种分布共用的参数（照 TradingView：24 行、买卖、价值区 70%、宽 30%）。 */
const common = (rows: number): StudyInput[] => [
  {
    key: 'layout',
    label: '行怎么分',
    type: 'enum',
    default: 'rows',
    options: [
      ['rows', '按行数'],
      ['ticks', '按每行几个最小价位'],
    ],
    legend: false,
  },
  { key: 'rows', label: '行数 / 每行几个最小价位', type: 'int', default: rows, min: 1, max: 1000 },
  {
    key: 'volume',
    label: '量',
    type: 'enum',
    default: 'upDown',
    options: [
      ['upDown', '买卖'],
      ['total', '总量'],
      ['delta', 'Delta'],
      ['trades', '笔数'],
    ],
  },
  { key: 'valueArea', label: '价值区（%）', type: 'int', default: 70, min: 1, max: 100 },
  { key: 'width', label: '最长的行占框宽（%）', type: 'int', default: 30, min: 1, max: 100, legend: false },
  { key: 'poc', label: '画 POC 线', type: 'bool', default: true },
  { key: 'valueAreaLines', label: '画价值区上下沿的线', type: 'bool', default: false },
  { key: 'extendPoc', label: 'POC 线画到图的右边', type: 'bool', default: false },
  { key: 'extendValueArea', label: '价值区的线画到图的右边', type: 'bool', default: false },
]

export const VOLUME_PROFILE_STUDIES: readonly StudyDef[] = [
  {
    id: 'volume-profile-visible',
    title: '可见范围成交量分布（Visible Range Volume Profile）',
    short: '可见范围分布',
    overlay: true,
    precision: null,
    needs: 'trades',
    range: 'visible',
    inputs: [
      ...common(24),
      {
        key: 'placement',
        label: '画在',
        type: 'enum',
        default: 'right',
        options: [
          ['right', '右边'],
          ['left', '左边'],
        ],
        legend: false,
      },
    ],
    compute: visibleProfile,
  },
  {
    id: 'volume-profile-tpo',
    title: '成交量分布（Volume profile）',
    short: '成交量分布',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      { key: 'period', label: '时段', type: 'enum', default: 'day', options: PERIODS },
      {
        key: 'sessionStart',
        label: '日、周从几点开始（UTC）',
        type: 'int',
        default: 0,
        min: 0,
        max: 23,
        legend: false,
      },
      {
        key: 'count',
        label: '只画最近几个时段（0 是全部）',
        type: 'int',
        default: 0,
        min: 0,
        max: 10_000,
        legend: false,
      },
      ...common(24),
      {
        key: 'placement',
        label: '从时段的哪边画',
        type: 'enum',
        default: 'left',
        options: [
          ['left', '左边（开始）'],
          ['right', '右边（结束）'],
        ],
        legend: false,
      },
    ],
    compute: periodProfiles,
  },
]
