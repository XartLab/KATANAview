// SPDX-License-Identifier: AGPL-3.0-only
import { chartLabel } from '../model/labels'
import type { BidAsk, ChartOptions } from '../model/types'
import { strokeRow } from '../render/canvas'
import { hasLabel, hasLine } from '../render/frame'
import type { ChartPrimitive, PrimitiveAxisLabel, PrimitiveHost } from './primitive'

// 内置可画层：买一、卖一的横线与价格轴标签（照 TradingView「Bid and Ask lines / labels」，2026-10-10 读自其博客公告）。
// 价格由宿主经 chart.setBidAsk 给：有哪一侧画哪一侧，没有就不画，不拿现价顶；开关（线、标签各自）看 options.bidAsk。

const valid = (price: number | null | undefined): price is number =>
  typeof price === 'number' && Number.isFinite(price) && price > 0

/** 两侧都没有价就是没有报价。 */
function clean(quote: BidAsk | null): BidAsk | null {
  if (!quote) return null
  const bid = valid(quote.bid) ? quote.bid : null
  const ask = valid(quote.ask) ? quote.ask : null
  return bid === null && ask === null ? null : { bid, ask }
}

type Side = { price: number; title: string; color: string }

const sides = (quote: BidAsk | null, options: ChartOptions): Side[] => {
  const { colors, localization } = options
  if (!quote) return []
  const out: Side[] = []
  if (quote.bid !== null)
    out.push({ price: quote.bid, title: chartLabel(localization.labels, 'line.bid'), color: colors.bid })
  if (quote.ask !== null)
    out.push({ price: quote.ask, title: chartLabel(localization.labels, 'line.ask'), color: colors.ask })
  return out
}

export function bidAskPrimitive() {
  let quote: BidAsk | null = null
  let host: PrimitiveHost | null = null
  const primitive: ChartPrimitive = {
    draw(scope) {
      if (!hasLine(scope.options.bidAsk)) return
      for (const side of sides(quote, scope.options))
        strokeRow(scope.ctx, scope.dpr, scope.width, scope.y(side.price), side.color)
    },
    axisLabels(scope): PrimitiveAxisLabel[] {
      if (!hasLabel(scope.options.bidAsk)) return []
      return sides(quote, scope.options).map((side) => ({
        price: side.price,
        text: scope.format(side.price),
        title: side.title,
        background: side.color,
      }))
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  return {
    primitive,
    /** 换报价；没变就不重画（盘口每 100ms 推一次，最优价大多没动）。 */
    setBidAsk(next: BidAsk | null) {
      const cleaned = clean(next)
      if (cleaned?.bid === quote?.bid && cleaned?.ask === quote?.ask) return
      quote = cleaned
      host?.requestUpdate()
    },
    bidAsk: (): BidAsk | null => (quote ? { ...quote } : null),
  }
}
