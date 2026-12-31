import { canon, dec, ZERO } from '@katanaview/ledger'
import type { PaperRouteQuote } from '@katanaview/market/wire/trading'

type Conversion = NonNullable<PaperRouteQuote['conversion']>
type Legs = PaperRouteQuote['legs']

// 比较相同换出量的逐档方案与各单独场所。先看最终换入量，整步截断后相同再比中间币结余。
export function bestConversion(
  first: PaperRouteQuote,
  settle: (sales: Legs) => Conversion | null,
): PaperRouteQuote | null {
  const accounts = new Set(first.legs.map((leg) => leg.account))
  const routes: { account: string | null; legs: Legs }[] = [
    { account: accounts.size === 1 ? first.legs[0]!.account : null, legs: first.legs },
  ]
  for (const { account, alone } of first.venues) {
    if (account === routes[0]!.account || !alone.depth?.length || !dec(alone.qty).eq(first.qty)) continue
    routes.push({ account, legs: alone.depth })
  }
  const paths = routes.map(({ account, legs }) => {
    const fees = legs.reduce((sum, leg) => sum.plus(leg.fee), ZERO)
    const proceeds = legs.reduce((sum, leg) => sum.plus(dec(leg.qty).times(leg.price)), ZERO).minus(fees)
    return { account, legs, fees, proceeds, conversion: settle(legs) }
  })
  const best = paths.reduce((a, b) => {
    if (!a.conversion) return b
    if (!b.conversion) return a
    const delta = dec(b.conversion.qty).comparedTo(a.conversion.qty) ?? 0
    return delta > 0 || (delta === 0 && dec(b.conversion.remainder).gt(a.conversion.remainder)) ? b : a
  })
  if (!best.conversion) return null
  const { comparison: _firstOnly, ...quote } = first
  return {
    ...quote,
    venues: first.venues.map((v) => ({
      ...v,
      routed: canon(best.legs.reduce((sum, l) => (l.account === v.account ? sum.plus(l.qty) : sum), ZERO)),
    })),
    legs: best.legs,
    fees: canon(best.fees),
    total: canon(best.proceeds),
    average: canon(best.proceeds.div(first.qty)),
    conversion: {
      ...best.conversion,
      paths: paths.map((p) => ({
        account: p.account,
        proceeds: canon(p.proceeds),
        qty: p.conversion?.qty ?? null,
        remainder: p.conversion?.remainder ?? null,
        selected: p === best,
      })),
    },
  }
}
