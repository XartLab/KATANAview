// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { priceTick } from './order-flow'
import { periodKey, pocIndex, profileRows, valueArea } from './profile'
import type { MarkEdge, MarkLine, StudyDef, StudyEnv, StudyInput, StudyInputs, StudyOutput } from './types'
import { emptyOutput } from './types'

// OHLC 增强（ATAS OHLC Plus，#620）。只读了 AtasPlatform/Indicators 仓库 Technical/OHLCPlus.cs 的算法、默认参数与界面选项
// （Develop 分支，2026-11-15 读）；那个仓库没有许可证，这里没有搬任何代码，实现是自己写的。
// - 七个时段：当日、前日、本周、上周、本月、上月、全部 K 线（ATAS 的 Contract）。每个时段九个价位：开、高、低、收、
//   中点（(高 + 低) / 2，ATAS 的 Equilibrium）、POC、VWAP、VAH、VAL（ATAS 的 UpdateLevels）。
// - 跟 ATAS 一样只画每个价位的当前值，不画历史上每一段：「画到当前柱」从最新一根画到右边（ATAS 的 LineType.Bar），
//   「满宽」横贯整张图（LineType.Full），「不画线」只写名字（LineType.None）。线名是 ATAS 的键名（dOpen、pPOC……），
//   价格轴上标价（ATAS 的 ShowPrice）。默认开关、颜色、线宽、线型照 ATAS 每个 LevelSettings 的初值：只开当日开盘 dOpen
//   与前日 POC pPOC。
// - 时段按 UTC 切，周从 UTC 周一起（同日线价位 daily-lines 与成交量分布，profile.ts 的 periodKey）。「前日」「上周」「上月」
//   是 K 线里当前那一段之前的一段，K 线里没有就不画。
// - POC、VAH、VAL 用 K 线的价位明细（priceVolumes，只有从逐笔建的柱才有）按 profile.ts 的 profileRows、pocIndex、valueArea 算，
//   一档一行；价值区比例默认 70（同本包成交量分布 volume-profile.ts 的默认）。没有价位明细的柱不算（同成交量分布），
//   一段里一根都没有就不画这三条。ATAS 的 POC、价值区、VWAP 是平台按逐笔算的；这里的 VWAP 按每根 (高 + 低 + 收) / 3 × 成交量加权
//   （同本应用 VWAP 指标的默认来源 hlc3），跟逐笔算的有差，待核对。

type LevelKind = 'Open' | 'High' | 'Low' | 'Close' | 'EQ' | 'POC' | 'VWAP' | 'VAH' | 'VAL'
type PeriodId = 'day' | 'prevDay' | 'week' | 'prevWeek' | 'month' | 'prevMonth' | 'all'

type Period = { id: PeriodId; prefix: string; name: string; unit: 'day' | 'week' | 'month' | null; back: 0 | 1 }

/** ATAS _keys 的前缀：当日 d、前日 p、本周 w、上周 pw、本月 m、上月 pm、合约 c。 */
const PERIODS: readonly Period[] = [
  { id: 'day', prefix: 'd', name: 'Current day', unit: 'day', back: 0 },
  { id: 'prevDay', prefix: 'p', name: 'Previous day', unit: 'day', back: 1 },
  { id: 'week', prefix: 'w', name: 'Current week', unit: 'week', back: 0 },
  { id: 'prevWeek', prefix: 'pw', name: 'Previous week', unit: 'week', back: 1 },
  { id: 'month', prefix: 'm', name: 'Current month', unit: 'month', back: 0 },
  { id: 'prevMonth', prefix: 'pm', name: 'Previous month', unit: 'month', back: 1 },
  { id: 'all', prefix: 'c', name: 'All bars', unit: null, back: 0 },
]

type Kind = { kind: LevelKind; name: string; color: string; width: number; dash?: MarkLine['dash'] }

/** ATAS LevelSettings 的初值（System.Drawing 的颜色名换成十六进制）：每个时段同一套。 */
const KINDS: readonly Kind[] = [
  { kind: 'Open', name: 'open', color: '#ffa500', width: 1 },
  { kind: 'High', name: 'high', color: '#008000', width: 1 },
  { kind: 'Low', name: 'low', color: '#ff0000', width: 1 },
  { kind: 'Close', name: 'close', color: '#808080', width: 1 },
  { kind: 'EQ', name: 'equilibrium', color: '#ffff00', width: 1, dash: 'dashed' },
  { kind: 'POC', name: 'POC', color: '#ffa500', width: 2 },
  { kind: 'VWAP', name: 'VWAP', color: '#4682b4', width: 2 },
  { kind: 'VAH', name: 'VAH', color: '#800080', width: 1, dash: 'dotted' },
  { kind: 'VAL', name: 'VAL', color: '#800080', width: 1, dash: 'dotted' },
]

/** ATAS 默认开着的只有这两个。 */
const DEFAULT_ON = new Set(['dOpen', 'pPOC'])

const keyOf = (period: Period, kind: Kind) => `${period.prefix}${kind.kind}`

const isProfileLevel = (kind: Kind) => kind.kind === 'POC' || kind.kind === 'VAH' || kind.kind === 'VAL'
const isEnabled = (inputs: StudyInputs, period: Period, kind: Kind) => inputs[`${keyOf(period, kind)}On`] === true

/** 一个时段在 K 线里的范围（含两端）；无数据或被跨界的柱覆盖时不画。 */
function rangeOf(
  bars: readonly Bar[],
  period: Period,
  lastBarTime: (bar: Bar) => number,
): { from: number; to: number } | null {
  const last = bars.length - 1
  if (last < 0) return null
  if (period.unit === null) return { from: 0, to: last }
  const unit = period.unit
  const keyAt = (index: number) => periodKey(bars[index].time, unit, 0)
  const endKeyAt = (index: number) => periodKey(lastBarTime(bars[index]), unit, 0)
  let to = last
  if (period.back === 1) {
    const current = endKeyAt(last)
    while (to >= 0 && keyAt(to) === current) to--
    if (to < 0) return null
  }
  const key = keyAt(to)
  let from = to
  while (from >= 0 && keyAt(from) === key) {
    if (endKeyAt(from) !== key) return null
    from--
  }
  if (from >= 0 && endKeyAt(from) >= key) return null
  return { from: from + 1, to }
}

type Values = Partial<Record<LevelKind, number>>

function levelsOf(bars: readonly Bar[], from: number, to: number, tick: number, share: number): Values {
  let high = -Infinity
  let low = Infinity
  let weighted = 0
  let volume = 0
  for (let index = from; index <= to; index++) {
    const bar = bars[index]
    high = Math.max(high, bar.high)
    low = Math.min(low, bar.low)
    weighted += ((bar.high + bar.low + bar.close) / 3) * bar.volume
    volume += bar.volume
  }
  const values: Values = {
    Open: bars[from].open,
    High: high,
    Low: low,
    Close: bars[to].close,
    EQ: (high + low) / 2,
  }
  if (volume > 0) values.VWAP = weighted / volume
  if (tick > 0) {
    const rows = profileRows(bars, from, to, tick, 1)
    const poc = pocIndex(rows.volume)
    if (poc >= 0) {
      values.POC = rows.price[poc]
      const area = valueArea(rows.volume, share, 1, poc)
      if (area) {
        values.VAH = rows.price[area.high]
        values.VAL = rows.price[area.low]
      }
    }
  }
  return values
}

function ohlcPlus(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  if (bars.length === 0) return emptyOutput()
  const lines: MarkLine[] = []
  const edges: MarkEdge[] = []
  const last = bars.length - 1
  const share = Number(inputs.valueArea) / 100
  const lineType = inputs.lineType
  const axis = inputs.showPrice !== false
  const lastBarTime = env.lastBarTime ?? ((bar: Bar) => bar.lastTime ?? bar.time)
  let step: number | undefined
  for (const period of PERIODS) {
    const enabled = KINDS.filter((kind) => isEnabled(inputs, period, kind))
    if (enabled.length === 0) continue
    const range = rangeOf(bars, period, lastBarTime)
    if (!range) continue
    const profileTick = enabled.some(isProfileLevel) ? (step ??= priceTick(bars, env.tick)) : 0
    const values = levelsOf(bars, range.from, range.to, profileTick, share)
    for (const kind of enabled) {
      const price = values[kind.kind]
      if (price === undefined || !Number.isFinite(price)) continue
      const key = keyOf(period, kind)
      const color = String(inputs[`${key}Color`])
      if (lineType !== 'none')
        lines.push({ from: lineType === 'full' ? 0 : last, to: null, price, color, width: kind.width, dash: kind.dash })
      edges.push({ price, color, width: kind.width, length: 0, text: key, textColor: color, axis })
    }
  }
  return { ...emptyOutput(), marks: { lines, edges } }
}

const levelInputs = (period: Period): StudyInput[] =>
  KINDS.flatMap((kind): StudyInput[] => {
    const key = keyOf(period, kind)
    return [
      {
        key: `${key}On`,
        label: `${period.name} ${kind.name}`,
        type: 'bool',
        default: DEFAULT_ON.has(key),
        legend: false,
      },
      {
        key: `${key}Color`,
        label: `${period.name} ${kind.name} color`,
        type: 'color',
        default: kind.color,
        legend: false,
      },
    ]
  })

export const OHLC_PLUS: StudyDef = {
  id: 'ohlc-plus',
  title: 'OHLC Plus',
  short: 'OHLC+',
  overlay: true,
  precision: null,
  needs: (inputs) =>
    PERIODS.some((period) => KINDS.some((kind) => isProfileLevel(kind) && isEnabled(inputs, period, kind)))
      ? 'optional-trades'
      : undefined,
  inputs: [
    ...PERIODS.flatMap(levelInputs),
    {
      key: 'lineType',
      label: 'Line',
      type: 'enum',
      default: 'bar',
      options: [
        ['bar', 'Till bar'],
        ['full', 'Full width'],
        ['none', 'None'],
      ],
      legend: false,
    },
    { key: 'showPrice', label: 'Show price', type: 'bool', default: true, legend: false },
    { key: 'valueArea', label: 'Value area (%)', type: 'int', default: 70, min: 1, max: 100, legend: false },
  ],
  compute: ohlcPlus,
}
