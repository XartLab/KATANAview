// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, type Dec } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'

type QuotePair = Pick<Instrument, 'base' | 'quote' | 'ref' | 'category' | 'product'>
type Leg = { ref: string; inverse: boolean }
type Path = { currency: string; first: Leg; second?: Leg }
const key = (a: string, b: string) => a + '\u0000' + b

// 以目录的基础币和报价币识别现货，不拼交易所后缀。不订阅衍生品、证券、只读参考目录。
export function dollarPairs(
  currencies: readonly string[],
  instruments: readonly QuotePair[],
  reference?: ReadonlySet<string>,
) {
  const codes = new Set(currencies.filter((c) => c && c !== 'USD'))
  const paths: Path[] = []
  const edges = new Map<string, Leg[]>()
  const edge = (a: string, b: string, leg: Leg) => {
    const id = key(a, b)
    const list = edges.get(id) ?? []
    list.push(leg)
    edges.set(id, list)
  }
  for (const { category, product, base, quote, ref } of instruments) {
    if (
      product !== 'spot' ||
      (category !== 'crypto' && category !== 'forex') ||
      reference?.has(ref) ||
      !base ||
      !quote ||
      base === quote
    )
      continue
    if ((base !== 'USD' && !codes.has(base)) || (quote !== 'USD' && !codes.has(quote))) continue
    edge(base, quote, { ref, inverse: false })
    edge(quote, base, { ref, inverse: true })
  }
  // 优先同币直接报价。交叉汇率的两段都要有现场价格，且只经过实际持有的币种，不将稳定币视为美元。
  for (const currency of codes) {
    for (const first of edges.get(key(currency, 'USD')) ?? []) paths.push({ currency, first })
    for (const via of codes) {
      if (via === currency) continue
      const legs = edges.get(key(currency, via))
      if (!legs) continue
      for (const first of legs)
        for (const second of edges.get(key(via, 'USD')) ?? []) paths.push({ currency, first, second })
    }
  }
  const refs = [...new Set(paths.flatMap((p) => (p.second ? [p.first.ref, p.second.ref] : [p.first.ref])))]
  return { paths, refs }
}

export function dollarQuotes(paths: readonly Path[], prices: ReadonlyMap<string, string>) {
  const leg = ({ ref, inverse }: Leg): Dec | null => {
    const amount = parseDec(prices.get(ref))
    return amount?.gt(0) ? (inverse ? dec('1').div(amount) : amount) : null
  }
  const spot = new Map<string, string>()
  const spotRef = new Map<string, string>()
  for (const { currency, first, second } of paths) {
    if (spot.has(currency)) continue
    const a = leg(first),
      b = second ? leg(second) : dec('1')
    if (!a || !b) continue
    spot.set(currency, canon(a.times(b)))
    spotRef.set(currency, second ? first.ref + ' · ' + second.ref : first.ref)
  }
  return { spot, spotRef }
}
