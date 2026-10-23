// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { sessionKey } from './order-flow'
import { emptyOutput, type MarkLine, type Series, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 初始平衡 IB（照 ATAS 开源的 Technical/InitialBalance.cs，2026-10-23 读；只照算法，没有搬代码）：
// 每个会话开头的一段（默认 60 分钟；也可按根数）的最高、最低是 IBH、IBL，中点是 IBM；IBH 往上、IBL 往下各按区间高度的
// 1、2、3 倍延伸三条线（IBHX1–3、IBLX1–3）。ATAS 按分钟时，会话第一根的时间加 N 分钟以后的第一根就不算进区间；按根数时
// 只算前 N 根。线从会话第一根画到会话最后一根（最新的会话画到右边）；开盘区间（会话第一根到区间最后一根）填一块底色。
// 区间还没走完时用到目前为止的最高最低（ATAS 也是边走边更新）。会话按 UTC 日，或每天自定的整点开始（同其它订单流指标）。

const MINUTE = 60_000

const COLORS = {
  high: '#4f8ff7',
  low: '#ff5a5a',
  mid: '#5bd36b',
  highX: '#e040fb',
  lowX: '#ab47bc',
  range: 'rgba(255, 214, 0, 0.12)',
}

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

/** 每个会话：第一根、最后一根（含）的序号。只留最近 days 个（0 是全部）。 */
function sessions(bars: readonly Bar[], inputs: StudyInputs): { from: number; to: number }[] {
  const result: { from: number; to: number }[] = []
  const key = (bar: Bar) => sessionKey(bar.time, inputs.session, n(inputs, 'sessionStart'))
  for (let index = 0; index < bars.length; index++) {
    if (index > 0 && key(bars[index]) === key(bars[index - 1])) continue
    if (result.length > 0) result[result.length - 1].to = index - 1
    result.push({ from: index, to: bars.length - 1 })
  }
  const days = n(inputs, 'days')
  return days > 0 ? result.slice(-days) : result
}

export function initialBalance(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const period = n(inputs, 'period')
  const byBars = inputs.periodType === 'bars'
  const lines: MarkLine[] = []
  const rangeHigh: Series = bars.map(() => null)
  const rangeLow: Series = bars.map(() => null)
  const multipliers = [n(inputs, 'x1'), n(inputs, 'x2'), n(inputs, 'x3')]
  for (const { from, to } of sessions(bars, inputs)) {
    const endTime = bars[from].time + period * MINUTE
    let last = from
    while (last + 1 <= to && (byBars ? last + 1 - from < period : bars[last + 1].time < endTime)) last++
    let high = -Infinity
    let low = Infinity
    for (let index = from; index <= last; index++) {
      high = Math.max(high, bars[index].high)
      low = Math.min(low, bars[index].low)
    }
    const end = to === bars.length - 1 ? null : to
    const line = (price: number, color: string) => lines.push({ from, to: end, price, color, width: 1 })
    line(high, COLORS.high)
    line(low, COLORS.low)
    line((high + low) / 2, COLORS.mid)
    if (inputs.extensions) {
      const size = high - low
      for (const x of multipliers) {
        if (x <= 0) continue
        line(high + size * x, COLORS.highX)
        line(low - size * x, COLORS.lowX)
      }
    }
    if (inputs.openRange)
      for (let index = from; index <= last; index++) {
        rangeHigh[index] = high
        rangeLow[index] = low
      }
  }
  const anchor = (key: string, values: Series) => ({
    key,
    title: key,
    kind: 'line' as const,
    values,
    color: COLORS.range,
  })
  return {
    ...emptyOutput(),
    anchors: [anchor('rangeHigh', rangeHigh), anchor('rangeLow', rangeLow)],
    bands: [{ upper: 'rangeHigh', lower: 'rangeLow', color: COLORS.range }],
    marks: { lines },
  }
}

const multiplier = (key: string, label: string, value: number) => ({
  key,
  label,
  type: 'float' as const,
  default: value,
  min: 0,
  max: 100,
  step: 0.5,
  legend: false,
})

export const INITIAL_BALANCE: StudyDef = {
  id: 'initial-balance',
  title: '初始平衡 IB（Initial Balance）',
  short: 'IB',
  overlay: true,
  precision: null,
  inputs: [
    {
      key: 'periodType',
      label: '区间按',
      type: 'enum',
      default: 'minutes',
      options: [
        ['minutes', '分钟'],
        ['bars', '根数'],
      ],
    },
    { key: 'period', label: '区间长度', type: 'int', default: 60, min: 1, max: 10_000 },
    {
      key: 'session',
      label: '会话',
      type: 'enum',
      default: 'default',
      options: [
        ['default', '每个会话（UTC 日）'],
        ['custom', '自定会话开始'],
      ],
      legend: false,
    },
    { key: 'sessionStart', label: '自定会话开始（UTC 时）', type: 'int', default: 0, min: 0, max: 23, legend: false },
    { key: 'openRange', label: '开盘区间底色', type: 'bool', default: true, legend: false },
    { key: 'extensions', label: '延伸线', type: 'bool', default: true, legend: false },
    multiplier('x1', '延伸倍数 1', 1),
    multiplier('x2', '延伸倍数 2', 2),
    multiplier('x3', '延伸倍数 3', 3),
    { key: 'days', label: '只算最近几个会话（0 是全部）', type: 'int', default: 20, min: 0, max: 1000, legend: false },
  ],
  compute: initialBalance,
}
