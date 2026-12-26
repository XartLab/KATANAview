// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'
import { priceTick } from './order-flow'
import { hoursInput, hoursText, shareText, sizeText } from './order-sizes'
import { recentSizes, type Recent } from './recent-sizes'
import { studyLabelId } from './study-labels'
import {
  emptyOutput,
  type MarkBubble,
  type MarkText,
  type StudyDef,
  type StudyEnv,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 找大单（功能照 ATAS 的 Cluster Search，2026-12-26 读 help.atas.net 17218581-cluster-search）：把每根柱的足迹按价位一格一格过一遍，
// 满足条件的格子标出来。条件有成交量、Delta、买卖比、笔数、在柱的哪一段，填了的要同时满足，填 0 的不看。
// 量的条件可以自己填，也可以按近期分布自动定（ATAS 的 Auto Filter，它没写怎么算）：排进近 24 小时全部格子的前百分之几。
// 一格几个最小价位并一行（ATAS 的 Price Range）：自动时一格约是价格的万分之二，BTC 是 10、ETH 是 0.5；只看这根柱自己的开盘价，
// 放大缩小、补历史都不变。

const ID = 'cluster-search'
const AUTO_ROW = 0.0002
/** 近期至少有多少格才拿之前的分布当门槛（前 1% 至少有几格）。 */
const LEAST_CELLS = 300
const FULL_AT = 8

const text = (key: string, value: string, values?: MarkText['values']): MarkText => ({
  id: studyLabelId.text(ID, key),
  text: value,
  ...(values ? { values } : {}),
})

/** 并好的一格：从 low 到 high 几个最小价位（含两头）。 */
type Row = { low: number; high: number; volume: number; buy: number; sell: number; trades: number }

/** 不小于 need 的 1、2、5、10、20、50…。 */
function autoRow(need: number): number {
  if (!(need > 1)) return 1
  const scale = 10 ** Math.floor(Math.log10(need))
  return scale * ([1, 2, 5].find((nice) => nice * scale >= need) ?? 10)
}

function rowsOf(bar: Bar, tick: number, given: number): Row[] {
  const levels = bar.priceVolumes
  if (!levels || !(tick > 0)) return []
  const group = given > 0 ? Math.round(given) : autoRow((bar.open * AUTO_ROW) / tick)
  const rows: Row[] = []
  let at = NaN
  for (let i = 0; i < levels.length; i += PRICE_VOLUME.stride) {
    const key = Math.floor(Math.round(levels[i + PRICE_VOLUME.price] / tick) / group)
    if (key !== at) {
      at = key
      const low = key * group * tick
      rows.push({ low, high: low + (group - 1) * tick, volume: 0, buy: 0, sell: 0, trades: 0 })
    }
    const row = rows[rows.length - 1]
    row.volume += levels[i + PRICE_VOLUME.volume]
    row.buy += levels[i + PRICE_VOLUME.buyVolume]
    row.sell += levels[i + PRICE_VOLUME.sellVolume]
    row.trades += levels[i + PRICE_VOLUME.trades]
  }
  return rows
}

/** 这一格在柱的哪一段：跟那一段有重叠就算。 */
function located(row: Row, bar: Bar, where: unknown): boolean {
  const [bottom, top] = [Math.min(bar.open, bar.close), Math.max(bar.open, bar.close)]
  switch (where) {
    case 'high':
      return row.high >= bar.high
    case 'low':
      return row.low <= bar.low
    case 'body':
      return row.high >= bottom && row.low <= top
    case 'upperWick':
      return row.low > top
    case 'lowerWick':
      return row.high < bottom
    default:
      return true
  }
}

type Found = Omit<MarkBubble, 'index'>
const walk = recentSizes<Found[]>(LEAST_CELLS)

export function clusterSearch(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const tick = priceTick(bars, env.tick)
  const n = (key: string) => Number(inputs[key]) || 0
  const [topPercent, hours, group] = [n('topPercent'), n('hours'), n('rowTicks')]
  const [minVolume, maxVolume, minDelta, ratio, minTrades] = [
    n('minVolume'),
    n('maxVolume'),
    n('minDelta'),
    n('ratio'),
    n('minTrades'),
  ]
  const places = Math.max(0, Math.ceil(-Math.log10(tick || 1) - 1e-9))
  const samples = (bar: Bar) => rowsOf(bar, tick, group).flatMap((row) => [row.volume, 1])
  const visit = (bar: Bar, recent: Recent): Found[] => {
    const least = topPercent > 0 ? recent.top(topPercent / 100) : 0
    let hits = rowsOf(bar, tick, group).filter((row) => {
      const delta = row.buy - row.sell
      const [more, less] = delta >= 0 ? [row.buy, row.sell] : [row.sell, row.buy]
      return (
        row.volume >= least &&
        row.volume >= minVolume &&
        (maxVolume <= 0 || row.volume <= maxVolume) &&
        Math.abs(delta) >= minDelta &&
        row.trades >= minTrades &&
        (ratio <= 0 || (more > 0 && more >= less * ratio)) &&
        (inputs.side !== 'buy' || delta > 0) &&
        (inputs.side !== 'sell' || delta < 0) &&
        located(row, bar, inputs.where)
      )
    })
    if (inputs.onlyLargest === true && hits.length > 1)
      hits = [hits.reduce((best, row) => (row.volume > best.volume ? row : best))]
    return hits.map((row) => {
      const delta = row.buy - row.sell
      const share = shareText(Math.max(1, recent.atLeast(row.volume)) / Math.max(1, recent.total))
      const past = hoursText(recent.hours)
      const values = {
        volume: sizeText(row.volume),
        buy: sizeText(row.buy),
        sell: sizeText(row.sell),
        delta: `${delta > 0 ? '+' : ''}${sizeText(delta)}`,
        trades: row.trades,
        low: row.low.toFixed(places),
        high: row.high.toFixed(places),
        share,
        hours: past,
      }
      // 气泡大小看它是门槛的几倍；没有量的门槛时都一样大。
      const floor = Math.max(least, minVolume)
      const strength = floor > 0 ? Math.min(1, Math.log2(row.volume / floor) / Math.log2(FULL_AT)) : 0
      return {
        id: `${bar.time}:${values.low}`,
        price: (row.low + row.high) / 2,
        color: String(delta >= 0 ? inputs.buyColor : inputs.sellColor),
        size: 10 + 14 * strength,
        row: { low: row.low - tick / 2, high: row.high + tick / 2 },
        tooltip: [
          text('volume', `Volume ${values.volume} · top ${share} in the last ${past}h`, values),
          text('sides', `Buy ${values.buy} · sell ${values.sell} · delta ${values.delta}`, values),
          text('row', `${values.low} – ${values.high} · ${row.trades} trades`, values),
        ],
      }
    })
  }
  const key = JSON.stringify([inputs, tick])
  const bubbles = walk(bars, key, hours, samples, visit).flatMap((list, index) =>
    list.map((item): MarkBubble => ({ ...item, index })),
  )
  return { ...emptyOutput(), marks: { bubbles } }
}

export const CLUSTER_SEARCH: StudyDef = {
  id: ID,
  title: 'Cluster Search',
  short: 'Cluster Search',
  overlay: true,
  precision: null,
  needs: 'trades',
  notes: [
    ['volume', 'Volume {volume} · top {share} in the last {hours}h'],
    ['sides', 'Buy {buy} · sell {sell} · delta {delta}'],
    ['row', '{low} – {high} · {trades} trades'],
  ],
  inputs: [
    {
      key: 'topPercent',
      label: 'Volume in the top (%, 0 = off)',
      type: 'float',
      default: 1,
      min: 0,
      max: 100,
      step: 0.1,
      legend: false,
    },
    hoursInput,
    {
      key: 'minVolume',
      label: 'Volume at least (0 = off)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 0.001,
      legend: false,
    },
    {
      key: 'maxVolume',
      label: 'Volume at most (0 = no limit)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 0.001,
      legend: false,
    },
    {
      key: 'minDelta',
      label: '|Delta| at least (0 = off)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1e12,
      step: 0.001,
      legend: false,
    },
    {
      key: 'ratio',
      label: 'One side at least N times the other (0 = off)',
      type: 'float',
      default: 0,
      min: 0,
      max: 1000,
      step: 0.1,
      legend: false,
    },
    {
      key: 'minTrades',
      label: 'Trades at least (0 = off)',
      type: 'int',
      default: 0,
      min: 0,
      max: 1e9,
      legend: false,
    },
    {
      key: 'side',
      label: 'Leading side',
      type: 'enum',
      default: 'any',
      options: [
        ['any', 'Either'],
        ['buy', 'Buyers'],
        ['sell', 'Sellers'],
      ],
      legend: false,
    },
    {
      key: 'where',
      label: 'Where in the bar',
      type: 'enum',
      default: 'any',
      options: [
        ['any', 'Anywhere'],
        ['high', 'At the high'],
        ['low', 'At the low'],
        ['body', 'Body'],
        ['upperWick', 'Upper wick'],
        ['lowerWick', 'Lower wick'],
      ],
      legend: false,
    },
    { key: 'onlyLargest', label: 'Only the largest in each bar', type: 'bool', default: false },
    {
      key: 'rowTicks',
      label: 'Ticks per row (0 = auto)',
      type: 'int',
      default: 0,
      min: 0,
      max: 1_000_000,
      zero: 'auto',
      legend: false,
    },
    { key: 'buyColor', label: 'Buyers lead', type: 'color', default: '#5bd36b', legend: false },
    { key: 'sellColor', label: 'Sellers lead', type: 'color', default: '#ff5a5a', legend: false },
  ],
  compute: clusterSearch,
}
