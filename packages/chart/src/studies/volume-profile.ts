// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { developingLevels, periodKey, pocIndex, profileRows, valueArea } from './profile'
import {
  emptyOutput,
  type MarkProfile,
  type Plot,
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

/**
 * 动态 POC、动态价值区的线（照 TradingView 成交量分布的 Developing POC、Developing VA，
 * https://www.tradingview.com/support/solutions/43000502040-volume-profile/，2026-10-26 读）：每个分布（ranges 里一段）从第一根到
 * 最后一根，每根收完时那一截的 POC、价值区上下沿，画成阶梯线，价位在那一行的中线（跟分布的 POC、价值区线一样）。分布与分布之间不连：
 * 每段第一根那一笔画成透明。帮助页没给颜色与默认开关：照分布的 POC 红、价值区蓝，默认不画，待核对。
 */
function developingPlots(
  bars: readonly Bar[],
  ranges: readonly [number, number][],
  inputs: StudyInputs,
  tick: number,
): Plot[] {
  const poc = inputs.developingPoc === true
  const va = inputs.developingVa === true
  if (!(tick > 0) || (!poc && !va)) return []
  const series = () => new Array<number | null>(bars.length).fill(null)
  const values = { poc: series(), high: series(), low: series() }
  const breaks = (color: string) => {
    const colors = new Array<string | null>(bars.length).fill(color)
    for (const [from] of ranges) colors[from] = 'rgba(0,0,0,0)'
    return colors
  }
  for (const [from, to] of ranges) {
    const group = rowGroup(bars, from, to, tick, String(inputs.layout), n(inputs, 'rows'))
    const levels = developingLevels(bars, from, to, tick, group, n(inputs, 'valueArea') / 100)
    const center = (group * tick - tick) / 2
    for (let k = 0; k < levels.poc.length; k++) {
      if (Number.isNaN(levels.poc[k])) continue
      values.poc[from + k] = levels.poc[k] + center
      values.high[from + k] = levels.high[k] + center
      values.low[from + k] = levels.low[k] + center
    }
  }
  const plots: Plot[] = []
  if (poc)
    plots.push({
      key: 'developingPoc',
      title: 'Developing POC',
      kind: 'step',
      values: values.poc,
      color: POC,
      colors: breaks(POC),
      width: 1,
    })
  if (va)
    for (const [key, title] of [
      ['high', 'Developing VAH'],
      ['low', 'Developing VAL'],
    ] as const)
      plots.push({
        key: key === 'high' ? 'developingVah' : 'developingVal',
        title,
        kind: 'step',
        values: values[key],
        color: VALUE_AREA_LINE,
        colors: breaks(VALUE_AREA_LINE),
        width: 1,
      })
  return plots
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
  return {
    ...emptyOutput(),
    plots: developingPlots(bars, [[visible.from, visible.to]], inputs, env.tick),
    marks: { profiles: profile ? [profile] : [] },
  }
}

/** 时段（照 ATAS 的 External Period）：分钟、小时按 UTC 整点切；日按 UTC 日（可自定开始的整点）；周从周一起；月从 1 号起。 */
const PERIODS = [
  ['m1', 'M1'],
  ['m5', 'M5'],
  ['m15', 'M15'],
  ['m30', 'M30'],
  ['h1', '1 hour'],
  ['h2', '2 hours'],
  ['h4', '4 hours'],
  ['h6', '6 hours'],
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', 'Month'],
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
  const shown = count > 0 ? ranges.slice(-count) : ranges
  const profiles: MarkProfile[] = []
  for (const [from, to] of shown) {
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
  return { ...emptyOutput(), plots: developingPlots(bars, shown, inputs, env.tick), marks: { profiles } }
}

/**
 * 自动锚定成交量分布的锚点（照 TradingView Auto Anchored Volume Profile 的 Anchor Period，
 * https://www.tradingview.com/support/solutions/43000703077-auto-anchored-volume-profile/，2026-10-26 读）：
 * - Highest High / Lowest Low / Highest Volume：最近 length 根里最高价最高、最低价最低、成交量最大的那根（并列取最近的那根：帮助页没说，待核对）；
 * - Session / Week / Month / Quarter / Year / Decade / Century：最近一个这种时段开始的那根（时段按 UTC，日从 0 点、周从周一起，跟按时段成交量分布一样）；
 * - Auto：日内图按 Session，1 日图按 Month，2–10 日按 Quarter，11–60 日按 Year，再大按 Decade（图的周期按相邻两根柱的最小间隔算）。
 * Earnings / Dividends / Splits 要公司事件数据，没有。
 */
const ANCHORS = [
  ['auto', 'Auto'],
  ['highestHigh', 'Highest high'],
  ['lowestLow', 'Lowest low'],
  ['highestVolume', 'Highest volume'],
  ['session', 'Session (day)'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['quarter', 'Quarter'],
  ['year', 'Year'],
  ['decade', 'Decade'],
  ['century', 'Century'],
] as const

/** 这个时间（毫秒，UTC）所在的季、年、十年、百年从哪个月开始（自 0 年 1 月数的月序号）；日、周、月照 periodKey。 */
function anchorKey(time: number, anchor: string): number {
  if (anchor === 'session') return periodKey(time, 'day', 0)
  if (anchor === 'week' || anchor === 'month') return periodKey(time, anchor, 0)
  const date = new Date(time)
  const year = date.getUTCFullYear()
  if (anchor === 'quarter') return year * 4 + Math.floor(date.getUTCMonth() / 3)
  if (anchor === 'year') return year
  if (anchor === 'decade') return Math.floor(year / 10)
  return Math.floor(year / 100)
}

/** Auto 按图的周期挑时段：照帮助页的分档（日内、1 日、2–10 日、11–60 日、更大）。 */
function autoAnchor(bars: readonly Bar[]): string {
  let span = Infinity
  for (let index = Math.max(1, bars.length - 50); index < bars.length; index++) {
    const step = bars[index].time - bars[index - 1].time
    if (step > 0) span = Math.min(span, step)
  }
  const days = span / 86_400_000
  if (!Number.isFinite(days) || days < 1) return 'session'
  if (days < 2) return 'month'
  if (days <= 10) return 'quarter'
  if (days <= 60) return 'year'
  return 'decade'
}

/** 锚点那根的序号：从它到最后一根合成分布。 */
export function anchorIndex(bars: readonly Bar[], anchor: string, length: number): number {
  const last = bars.length - 1
  if (last < 0) return -1
  const chosen = anchor === 'auto' ? autoAnchor(bars) : anchor
  if (chosen === 'highestHigh' || chosen === 'lowestLow' || chosen === 'highestVolume') {
    const first = Math.max(0, last - Math.max(1, Math.round(length)) + 1)
    let best = last
    for (let index = last - 1; index >= first; index--) {
      const bar = bars[index]
      const top = bars[best]
      if (
        chosen === 'highestHigh'
          ? bar.high > top.high
          : chosen === 'lowestLow'
            ? bar.low < top.low
            : bar.volume > top.volume
      )
        best = index
    }
    return best
  }
  const key = anchorKey(bars[last].time, chosen)
  let index = last
  while (index > 0 && anchorKey(bars[index - 1].time, chosen) === key) index--
  return index
}

/** 自动锚定成交量分布：从锚点那根到最后一根一个分布，框也是这一段。 */
export function autoAnchoredProfile(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const from = anchorIndex(bars, String(inputs.anchor), n(inputs, 'length'))
  if (from < 0) return emptyOutput()
  const to = bars.length - 1
  const profile = profileOf(
    bars,
    from,
    to,
    [from, to],
    inputs,
    env.tick,
    inputs.placement === 'left' ? 'left' : 'right',
  )
  return {
    ...emptyOutput(),
    plots: developingPlots(bars, [[from, to]], inputs, env.tick),
    marks: { profiles: profile ? [profile] : [] },
  }
}

/** 几种分布共用的参数（照 TradingView：24 行、买卖、价值区 70%、宽 30%）。 */
const common = (rows: number): StudyInput[] => [
  {
    key: 'layout',
    label: 'Row layout',
    type: 'enum',
    default: 'rows',
    options: [
      ['rows', 'By row count'],
      ['ticks', 'By ticks per row'],
    ],
    legend: false,
  },
  { key: 'rows', label: 'Rows / ticks per row', type: 'int', default: rows, min: 1, max: 1000 },
  {
    key: 'volume',
    label: 'Volume',
    type: 'enum',
    default: 'upDown',
    options: [
      ['upDown', 'Up/Down'],
      ['total', 'Total'],
      ['delta', 'Delta'],
      ['trades', 'Trades'],
    ],
  },
  { key: 'valueArea', label: 'Value area (%)', type: 'int', default: 70, min: 1, max: 100 },
  { key: 'width', label: 'Longest row width (% of box)', type: 'int', default: 30, min: 1, max: 100, legend: false },
  { key: 'poc', label: 'Show POC line', type: 'bool', default: true },
  { key: 'valueAreaLines', label: 'Show value area lines', type: 'bool', default: false },
  { key: 'extendPoc', label: 'Extend POC line to the right', type: 'bool', default: false },
  { key: 'extendValueArea', label: 'Extend value area lines to the right', type: 'bool', default: false },
  { key: 'developingPoc', label: 'Show developing POC', type: 'bool', default: false },
  { key: 'developingVa', label: 'Show developing value area', type: 'bool', default: false },
]

export const VOLUME_PROFILE_STUDIES: readonly StudyDef[] = [
  {
    id: 'volume-profile-visible',
    title: 'Visible Range Volume Profile',
    short: 'Visible range profile',
    overlay: true,
    precision: null,
    needs: 'trades',
    range: 'visible',
    inputs: [
      ...common(24),
      {
        key: 'placement',
        label: 'Placement',
        type: 'enum',
        default: 'right',
        options: [
          ['right', 'Right'],
          ['left', 'Left'],
        ],
        legend: false,
      },
    ],
    compute: visibleProfile,
  },
  {
    id: 'volume-profile-tpo',
    title: 'Volume profile & TPO',
    short: 'Volume profile',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      { key: 'period', label: 'Period', type: 'enum', default: 'day', options: PERIODS },
      {
        key: 'sessionStart',
        label: 'Day/week start hour (UTC)',
        type: 'int',
        default: 0,
        min: 0,
        max: 23,
        legend: false,
      },
      {
        key: 'count',
        label: 'Only the last periods (0 = all)',
        type: 'int',
        default: 0,
        min: 0,
        max: 10_000,
        legend: false,
      },
      ...common(24),
      {
        key: 'placement',
        label: 'Draw from period side',
        type: 'enum',
        default: 'left',
        options: [
          ['left', 'Left (start)'],
          ['right', 'Right (end)'],
        ],
        legend: false,
      },
    ],
    compute: periodProfiles,
  },
  {
    id: 'volume-profile-auto-anchored',
    title: 'Auto Anchored Volume Profile',
    short: 'Auto anchored profile',
    overlay: true,
    precision: null,
    needs: 'trades',
    inputs: [
      // 帮助页没给默认值：锚点默认 Auto（帮助页列在第一个）、Length 20、画在右边（跟锚定成交量分布画图工具一样），都待核对。
      { key: 'anchor', label: 'Anchor', type: 'enum', default: 'auto', options: ANCHORS },
      { key: 'length', label: 'Bars to find the anchor', type: 'int', default: 20, min: 1, max: 5000 },
      ...common(24),
      {
        key: 'placement',
        label: 'Placement',
        type: 'enum',
        default: 'right',
        options: [
          ['right', 'Right'],
          ['left', 'Left'],
        ],
        legend: false,
      },
    ],
    compute: autoAnchoredProfile,
  },
]
