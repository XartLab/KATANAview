import { PRICE_VOLUME, type Bar } from '../model/types'
import { emptyOutput, type Series, type StudyDef, type StudyInput, type StudyInputs, type TableFormat, type TableRow } from './types'

// 集群统计（照 ATAS Cluster Statistics，2026-10-08 读自 ATAS 开源的 Technical/ClusterStatistic.cs）：每根柱一列、每项统计一行的表格副图。
// - 16 行，名字照 ATAS；默认开 Delta、Session Delta、Volume。
// - Ask / Bid 是主动买 / 主动卖量（有价位明细时按价位加，没有时用 buyVolume 与 volume − buyVolume）；Delta = Ask − Bid。
// - Delta/Volume = |Delta| ÷ 成交量 × 100%；Session Delta/Volume = 会话 Delta ÷ 会话成交量 × 100%（带正负）。
// - Delta Change 是跟上一根的 Delta 之差，会话第一根是 0；会话值（Session …）在会话开始时清零。
// - Volume/sec = 成交量 ÷ 柱的秒数（最后一笔减开头，0 秒按 1 秒）；Duration 是这个秒数取整；Height 是最高减最低；Time 是开盘时刻。
// - 行能在图上拖行名排序（照 ATAS），先后存在参数 rowOrder 里。
// - 底色：Ask、Bid、Delta、Delta/Volume 看这根柱 Delta 的正负；会话那两行看会话值的正负；Max / Min Delta、Delta Change 看自己的正负；
//   正的用买方色，其余（含 0）用卖方色。成交量、笔数、高度、时间、时长用中性色。深浅按 weights（ATAS 的 Time 行按会话成交量）。

const DAY = 86_400_000
const HOUR = 3_600_000

type Spec = readonly [key: string, title: string, on: boolean, format: TableFormat]

/** 行：照 ATAS 的默认顺序。 */
export const CLUSTER_ROWS: readonly Spec[] = [
  ['ask', 'Ask', false, 'volume'],
  ['bid', 'Bid', false, 'volume'],
  ['delta', 'Delta', true, 'volume'],
  ['deltaVolume', 'Delta/Volume', false, 'percent'],
  ['sessionDelta', 'Session Delta', true, 'volume'],
  ['sessionDeltaVolume', 'Session Delta/Volume', false, 'percent'],
  ['maxDelta', 'Max.Delta', false, 'volume'],
  ['minDelta', 'Min.Delta', false, 'volume'],
  ['deltaChange', 'Delta Change', false, 'volume'],
  ['volume', 'Volume', true, 'volume'],
  ['volumePerSecond', 'Volume/sec', false, 'volume'],
  ['sessionVolume', 'Session Volume', false, 'volume'],
  ['trades', 'Trades', false, 'count'],
  ['height', 'Height', false, 'price'],
  ['time', 'Time', false, 'time'],
  ['duration', 'Duration', false, 'seconds'],
]

const inputs: StudyInput[] = [
  ...CLUSTER_ROWS.map(([key, title, on]): StudyInput => ({ key, label: `行 · ${title}`, type: 'bool', default: on })),
  { key: 'session', label: '会话值清零', type: 'enum', default: 'default', options: [['default', '每个会话（UTC 日）'], ['custom', '自定会话开始'], ['none', '不清零']] },
  { key: 'sessionStart', label: '自定会话开始（UTC 时）', type: 'int', default: 0, min: 0, max: 23 },
  { key: 'visibleProportion', label: '深浅只按看得见的柱', type: 'bool', default: false },
  { key: 'centerAlign', label: '数字居中', type: 'bool', default: false },
  { key: 'hideHeaders', label: '隐藏行名（指着时显示）', type: 'bool', default: false },
  { key: 'rowOrder', label: '行的先后', type: 'order', default: '' },
]

/** 行的先后：rowOrder 里排过的在前、按它的顺序，没排过的接在后面、按 ATAS 的默认顺序。 */
function ordered(keys: readonly string[], order: unknown): string[] {
  const listed = typeof order === 'string' ? order.split(',').filter((key) => keys.includes(key)) : []
  return [...listed, ...keys.filter((key) => !listed.includes(key))]
}

/** 这根柱的主动买、主动卖量：有价位明细时按价位加（方向不明的不算），没有时用 buyVolume；都没有是 null。 */
function sides(bar: Bar): [number, number] | null {
  const levels = bar.priceVolumes
  if (levels) {
    let buy = 0
    let sell = 0
    for (let at = 0; at < levels.length; at += PRICE_VOLUME.stride) { buy += levels[at + PRICE_VOLUME.buyVolume]; sell += levels[at + PRICE_VOLUME.sellVolume] }
    return [buy, sell]
  }
  return bar.buyVolume === undefined ? null : [bar.buyVolume, bar.volume - bar.buyVolume]
}

function tradeCount(bar: Bar): number | null {
  const levels = bar.priceVolumes
  if (!levels) return null
  let count = 0
  for (let at = 0; at < levels.length; at += PRICE_VOLUME.stride) count += levels[at + PRICE_VOLUME.trades]
  return count
}

/** 会话的编号：换了就清零。custom 按每天 start 点（UTC）开始，none 不清零。 */
function sessionKey(time: number, mode: unknown, start: number): number {
  if (mode === 'none') return 0
  return Math.floor((time - (mode === 'custom' ? start * HOUR : 0)) / DAY)
}

const sign = (value: number | null): 1 | -1 | 0 => value === null ? 0 : value > 0 ? 1 : -1

export function clusterStatistics(bars: readonly Bar[], given: StudyInputs) {
  const count = bars.length
  const column = () => new Array<number | null>(count).fill(null)
  const values: Record<string, Series> = {}
  const weights: Record<string, Series> = {}
  const tones: Record<string, (1 | -1 | 0)[]> = {}
  for (const [key] of CLUSTER_ROWS) { values[key] = column(); weights[key] = column(); tones[key] = new Array(count).fill(0) }
  const put = (key: string, index: number, value: number | null, weight: number | null, tone: 1 | -1 | 0 = 0) => {
    values[key][index] = value
    weights[key][index] = value === null ? null : weight
    tones[key][index] = tone
  }

  let session = NaN
  let sessionVolume = 0
  let sessionDelta = 0
  let previousDelta: number | null = null
  for (let index = 0; index < count; index++) {
    const bar = bars[index]
    const key = sessionKey(bar.time, given.session, Number(given.sessionStart) || 0)
    const fresh = key !== session
    if (fresh) { session = key; sessionVolume = 0; sessionDelta = 0; previousDelta = null }
    const split = sides(bar)
    const delta = split ? split[0] - split[1] : null
    sessionVolume += bar.volume
    if (delta !== null) sessionDelta += delta
    const change = delta === null ? null : previousDelta === null ? 0 : delta - previousDelta
    previousDelta = delta
    const tone = sign(delta)
    put('ask', index, split?.[0] ?? null, split?.[0] ?? null, tone)
    put('bid', index, split?.[1] ?? null, split?.[1] ?? null, tone)
    put('delta', index, delta, delta === null ? null : Math.abs(delta), tone)
    const perVolume = delta === null ? null : bar.volume === 0 ? 0 : (Math.abs(delta) * 100) / bar.volume
    put('deltaVolume', index, perVolume, perVolume, tone)
    put('sessionDelta', index, sessionDelta, Math.abs(sessionDelta), sign(sessionDelta))
    const sessionPerVolume = sessionVolume === 0 ? 0 : (sessionDelta * 100) / sessionVolume
    put('sessionDeltaVolume', index, sessionPerVolume, Math.abs(sessionPerVolume), sign(sessionPerVolume))
    put('maxDelta', index, bar.maxDelta ?? null, bar.maxDelta === undefined ? null : Math.abs(bar.maxDelta), sign(bar.maxDelta ?? null))
    put('minDelta', index, bar.minDelta ?? null, bar.minDelta === undefined ? null : Math.abs(bar.minDelta), sign(bar.minDelta ?? null))
    put('deltaChange', index, change, change === null ? null : Math.abs(change), sign(change))
    put('volume', index, bar.volume, bar.volume)
    const seconds = bar.lastTime === undefined ? null : (bar.lastTime - bar.time) / 1000
    const rate = seconds === null ? null : bar.volume / (seconds === 0 ? 1 : seconds)
    put('volumePerSecond', index, rate, rate)
    put('sessionVolume', index, sessionVolume, sessionVolume)
    const trades = tradeCount(bar)
    put('trades', index, trades, trades)
    put('height', index, bar.high - bar.low, bar.high - bar.low)
    put('time', index, bar.time, sessionVolume)
    put('duration', index, seconds === null ? null : Math.trunc(seconds), seconds === null ? null : Math.trunc(seconds))
  }

  const specs = new Map(CLUSTER_ROWS.map((spec) => [spec[0], spec]))
  const shown = ordered(CLUSTER_ROWS.map(([key]) => key), given.rowOrder).filter((key) => given[key] === true)
  const rows: TableRow[] = shown.map((key) => {
    const [, title, , format] = specs.get(key)!
    let max = 0
    for (const weight of weights[key]) if (weight !== null && weight > max) max = weight
    return { key, title, values: values[key], weights: weights[key], tones: tones[key], max, format }
  })
  return {
    ...emptyOutput(),
    table: {
      rows,
      scale: given.visibleProportion === true ? 'visible' as const : 'all' as const,
      align: given.centerAlign === true ? 'center' as const : 'left' as const,
      headers: given.hideHeaders === true ? 'hover' as const : 'always' as const,
      order: 'rowOrder',
    },
  }
}

export const CLUSTER_STATISTICS: StudyDef = {
  id: 'cluster-statistics',
  title: '集群统计（Cluster Statistics）',
  short: '集群统计',
  overlay: false,
  precision: null,
  needs: 'trades',
  table: true,
  inputs,
  compute: clusterStatistics,
}
