import { canon, dec, ZERO } from '@katanaview/ledger'
import type { PaperRouteQuote } from '@katanaview/market/wire/trading'

// 每个场所只取询价量内独立可成的档位，不再叠加路由命中的同一档流动性。
export function routeDepth(quote: PaperRouteQuote, account?: string | null) {
  const buy = quote.side === 'buy'
  const levels = quote.venues
    .filter((v) => !account || account === v.account)
    .flatMap((v) => v.alone?.depth ?? [])
    .map((leg) => {
      const gross = dec(leg.price).times(leg.qty)
      const amount = buy ? gross.plus(leg.fee) : gross.minus(leg.fee)
      return { ...leg, amount, net: amount.div(leg.qty) }
    })
    .sort((a, b) => (buy ? 1 : -1) * (a.net.comparedTo(b.net) ?? 0))
  let total = ZERO
  let quantity = ZERO
  return levels.map(({ amount, net, ...leg }) => {
    total = total.plus(amount)
    quantity = quantity.plus(leg.qty)
    return { ...leg, net: canon(net), quantity: canon(quantity), average: canon(total.div(quantity)) }
  })
}
