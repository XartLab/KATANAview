// SPDX-License-Identifier: AGPL-3.0-only
import { BIG_ORDER, type Bar } from '../model/types'
import { hoursInput, hoursText, LEAST_ORDERS, orderSamples, shareText, sizeText } from './order-sizes'
import { recentSizes, type Recent } from './recent-sizes'
import { studyLabelId } from './study-labels'
import { emptyOutput, type MarkBubble, type MarkText, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 自适应大单（功能照 ATAS 的 Big Trades Adaptive：门槛由指标按行情自己定，用户只调松紧；2026-12-26 读 help.atas.net 与 atas.net
// 的指标介绍，ATAS 没写怎么算）。这里的算法是自己定的：每笔主动单（同一毫秒、同方向的成交合一笔）跟这根柱之前 24 小时里的
// 全部主动单比，排进前 topPercent% 的画气泡，画在成交均价上；气泡大小看它是门槛的几倍。
// 默认前 0.1%：2026-12-26 实测 OKX BTC 永续 17.6 分钟 3,308 笔单，前 0.1% 约 5 分钟一笔、占成交量 19%，5 分钟图上大约一根一个。
// 单笔大小只有从逐笔建的柱才有（Bar.bigOrders）；每根柱只留最大的 200 笔（MAX_BIG_ORDERS），周期长、比例又放得松时画到 200 笔为止。

const ID = 'adaptive-big-trades'
/** 门槛的 16 倍起气泡画到最大。 */
const FULL_AT = 16

const text = (key: string, value: string, values?: MarkText['values']): MarkText => ({
  id: studyLabelId.text(ID, key),
  text: value,
  ...(values ? { values } : {}),
})

type Found = Omit<MarkBubble, 'index'>
const walk = recentSizes<Found[]>()

export function adaptiveBigTrades(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const fraction = Number(inputs.topPercent) / 100
  const hours = Number(inputs.hours)
  const small = Number(inputs.minSize)
  const large = Math.max(small, Number(inputs.maxSize))
  const labels = inputs.labels !== false
  const visit = (bar: Bar, recent: Recent): Found[] => {
    const orders = bar.bigOrders
    if (!orders || orders.length === 0 || recent.total < LEAST_ORDERS) return []
    const least = recent.top(fraction)
    const out: Found[] = []
    for (let at = 0; at < orders.length; at += BIG_ORDER.stride) {
      const size = orders[at + BIG_ORDER.size]
      // 从大到小排着，到门槛以下就没有了。
      if (size < least) break
      const buy = orders[at + BIG_ORDER.side] > 0
      if (inputs.side === (buy ? 'sell' : 'buy')) continue
      const price = orders[at + BIG_ORDER.price]
      const time = new Date(orders[at + BIG_ORDER.time]).toISOString().slice(11, 19)
      const shown = sizeText(size)
      const share = shareText(Math.max(1, recent.atLeast(size)) / Math.max(1, recent.total))
      const total = recent.total.toLocaleString('en-US')
      const past = hoursText(recent.hours)
      const strength = Math.min(1, Math.log2(size / least) / Math.log2(FULL_AT))
      const fills = orders[at + BIG_ORDER.fills]
      out.push({
        id: `${orders[at + BIG_ORDER.time]}:${price}:${size}:${buy ? 1 : -1}`,
        price,
        color: String(buy ? inputs.buyColor : inputs.sellColor),
        size: small + (large - small) * strength,
        ...(labels ? { value: size } : {}),
        tooltip: [
          buy
            ? text('buy', `Aggressive buy ${shown}`, { size: shown })
            : text('sell', `Aggressive sell ${shown}`, { size: shown }),
          text('rank', `Top ${share} of ${total} orders in the last ${past}h`, { share, total, hours: past }),
          text('least', `Counts as big from ${sizeText(least)}`, { size: sizeText(least) }),
          text('fill', `Average ${price} · ${fills} fills · ${time} UTC`, { price, fills, time }),
        ],
      })
    }
    return out
  }
  const key = JSON.stringify([fraction, small, large, labels, inputs.side, inputs.buyColor, inputs.sellColor, hours])
  const bubbles = walk(bars, key, hours, orderSamples, visit).flatMap((list, index) =>
    list.map((item): MarkBubble => ({ ...item, index })),
  )
  return { ...emptyOutput(), marks: { bubbles } }
}

export const ADAPTIVE_BIG_TRADES: StudyDef = {
  id: ID,
  title: 'Adaptive Big Trades',
  short: 'Adaptive Big Trades',
  overlay: true,
  precision: null,
  needs: 'trades',
  notes: [
    ['buy', 'Aggressive buy {size}'],
    ['sell', 'Aggressive sell {size}'],
    ['rank', 'Top {share} of {total} orders in the last {hours}h'],
    ['least', 'Counts as big from {size}'],
    ['fill', 'Average {price} · {fills} fills · {time} UTC'],
  ],
  inputs: [
    { key: 'topPercent', label: 'Mark the largest (%)', type: 'float', default: 0.1, min: 0.01, max: 5, step: 0.01 },
    hoursInput,
    {
      key: 'side',
      label: 'Side',
      type: 'enum',
      default: 'any',
      options: [
        ['any', 'Buys and sells'],
        ['buy', 'Buys only'],
        ['sell', 'Sells only'],
      ],
      legend: false,
    },
    { key: 'minSize', label: 'Min bubble size', type: 'int', default: 16, min: 4, max: 200, legend: false },
    { key: 'maxSize', label: 'Max bubble size', type: 'int', default: 48, min: 4, max: 200, legend: false },
    { key: 'labels', label: 'Show size in bubbles', type: 'bool', default: true, legend: false },
    { key: 'buyColor', label: 'Buy color', type: 'color', default: '#5bd36b', legend: false },
    { key: 'sellColor', label: 'Sell color', type: 'color', default: '#ff5a5a', legend: false },
  ],
  compute: adaptiveBigTrades,
}
