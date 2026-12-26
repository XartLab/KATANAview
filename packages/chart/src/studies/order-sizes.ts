// SPDX-License-Identifier: AGPL-3.0-only
import { ORDER_SIZE, type Bar } from '../model/types'
import type { StudyInput } from './types'

// 按单笔大小算的指标（自适应大单、按大小分层的 CVD）共用的取数。

/** 一根柱里每种大小各有几笔单（买卖一起），给 recentSizes 当样本。 */
export function orderSamples(bar: Bar): Float64Array {
  const rows = bar.orderSizes
  if (!rows) return new Float64Array(0)
  const out = new Float64Array((rows.length / ORDER_SIZE.stride) * 2)
  for (let at = 0, k = 0; at < rows.length; at += ORDER_SIZE.stride) {
    out[k++] = rows[at + ORDER_SIZE.size]
    out[k++] = rows[at + ORDER_SIZE.buys] + rows[at + ORDER_SIZE.sells]
  }
  return out
}

/** 之前至少有多少笔单才按分布定门槛，不够时不画：前 0.1% 至少要有一笔。 */
export const LEAST_ORDERS = 1000

/** 按近期多久的分布定（小时）：默认一天，BTC、ETH 永续日内几个时段的冷热都看过一遍。 */
export const hoursInput: StudyInput = {
  key: 'hours',
  label: 'Compare with the last (hours)',
  type: 'int',
  default: 24,
  min: 1,
  max: 720,
  legend: false,
}

/** 写在说明里的数：最多四位有效数字，不写成科学计数。 */
export const sizeText = (value: number) =>
  Number(value.toPrecision(value >= 1000 ? 6 : 4)).toLocaleString('en-US', { maximumFractionDigits: 8 })

/** 说明里的「最近几小时」：写实际看过的，不写要求的。 */
export const hoursText = (hours: number) => String(Math.max(0.1, Number(hours.toFixed(1))))

/** 占百分之几：小于 0.01% 写两位有效数字。 */
export const shareText = (share: number) => {
  const percent = share * 100
  return `${percent >= 0.01 ? Number(percent.toFixed(2)) : Number(percent.toPrecision(2))}%`
}
