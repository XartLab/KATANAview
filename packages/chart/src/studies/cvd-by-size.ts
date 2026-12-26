// SPDX-License-Identifier: AGPL-3.0-only
import { ORDER_SIZE, type Bar } from '../model/types'
import { sessionInputs, sessionKey } from './order-flow'
import { hoursInput, LEAST_ORDERS, orderSamples, sizeText } from './order-sizes'
import { recentSizes, type Recent } from './recent-sizes'
import {
  emptyOutput,
  type Plot,
  type Series,
  type StudyDef,
  type StudyInputs,
  type StudyNote,
  type StudyOutput,
} from './types'

// 按大小单分开的 CVD（功能照 ATAS 的 CVD Pro (Multi)：按单笔大小分几档，各画一条累计 Delta，单越大线越粗；2026-12-26 读
// atas.net/blog/cvd-pro。ATAS 分五档、每档的上下限要用户自己填，换品种要重填）。这里分小、中、大三档，界限默认按近期分布自动定，也能自己填。
// 三条线加起来就是普通的 CVD（方向不明的成交两边都不算）。
// 默认前 1% 算大单、后 80% 算小单：2026-12-26 实测 OKX 永续一刻钟，前 1% 的单占成交量 45%（BTC）/ 44%（ETH），
// 后 80% 的单一共只占 7% / 6%，中间那档占剩下的一半左右。

const ID = 'cvd-pro-multi'
const COLORS = ['#7aa2f7', '#e0c35a', '#ff8a3d'] as const

/** 一根柱三档各自的净主动买量，和写着界限的说明（排数字慢，跟着这根一起记住，不每次重排）。 */
type Split = { delta: [number, number, number]; note: StudyNote }
const walk = recentSizes<Split | null>(LEAST_ORDERS)

export function cvdBySize(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const [smallBelow, largeFrom] = [Number(inputs.smallBelow), Number(inputs.largeFrom)]
  const [smallPercent, largePercent, hours] = [
    Number(inputs.smallPercent),
    Number(inputs.largePercent),
    Number(inputs.hours),
  ]
  const visit = (bar: Bar, recent: Recent): Split | null => {
    const rows = bar.orderSizes
    if (!rows) return null
    const large = largeFrom > 0 ? largeFrom : recent.top(largePercent / 100)
    const small = Math.min(large, smallBelow > 0 ? smallBelow : recent.top(1 - smallPercent / 100))
    const delta: Split['delta'] = [0, 0, 0]
    for (let at = 0; at < rows.length; at += ORDER_SIZE.stride) {
      const size = rows[at + ORDER_SIZE.size]
      delta[size < small ? 0 : size < large ? 1 : 2] +=
        size * (rows[at + ORDER_SIZE.buys] - rows[at + ORDER_SIZE.sells])
    }
    const values = { small: sizeText(small), large: Number.isFinite(large) ? sizeText(large) : '∞' }
    return {
      delta,
      note: {
        key: 'bounds',
        text: `small < ${values.small}, large ≥ ${values.large}; above 0 = net buying`,
        values,
      },
    }
  }
  const key = JSON.stringify([smallBelow, largeFrom, smallPercent, largePercent, hours])
  const splits = walk(bars, key, hours, orderSamples, visit)
  const lines: Series[] = [0, 1, 2].map(() => new Array<number | null>(bars.length).fill(null))
  const notes: (StudyNote | null)[] = new Array(bars.length).fill(null)
  const total = [0, 0, 0]
  let session = NaN
  splits.forEach((split, index) => {
    const now = sessionKey(bars[index].time, inputs.session, Number(inputs.sessionStart) || 0)
    if (now !== session) {
      session = now
      total.fill(0)
    }
    if (!split) {
      notes[index] = { key: 'missing', text: 'No single-order sizes for this bar' }
      return
    }
    split.delta.forEach((value, k) => (lines[k][index] = total[k] += value))
    notes[index] = split.note
  })
  const plot = (k: 0 | 1 | 2, id: string, title: string): Plot => ({
    key: id,
    title,
    kind: 'line',
    values: lines[k],
    color: COLORS[k],
    width: k + 1,
  })
  return {
    ...emptyOutput(),
    plots: [plot(0, 'small', 'Small'), plot(1, 'medium', 'Medium'), plot(2, 'large', 'Large')],
    levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }],
    notes,
  }
}

export const CVD_BY_SIZE: StudyDef = {
  id: ID,
  title: 'CVD by Order Size',
  short: 'CVD by size',
  overlay: false,
  precision: null,
  needs: 'trades',
  notes: [
    ['bounds', 'small < {small}, large ≥ {large}; above 0 = net buying'],
    ['missing', 'No single-order sizes for this bar'],
  ],
  inputs: [
    {
      key: 'largePercent',
      label: 'Large: the top (%)',
      type: 'float',
      default: 1,
      min: 0.01,
      max: 50,
      step: 0.01,
      legend: false,
    },
    {
      key: 'smallPercent',
      label: 'Small: the bottom (%)',
      type: 'float',
      default: 80,
      min: 1,
      max: 99.9,
      step: 0.1,
      legend: false,
    },
    hoursInput,
    {
      key: 'largeFrom',
      label: 'Large from this size (0 = auto)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 0.001,
      zero: 'auto',
      legend: false,
    },
    {
      key: 'smallBelow',
      label: 'Small below this size (0 = auto)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 0.001,
      zero: 'auto',
      legend: false,
    },
    ...sessionInputs('Session reset'),
  ],
  compute: cvdBySize,
}
