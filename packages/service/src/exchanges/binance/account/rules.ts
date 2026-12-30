// SPDX-License-Identifier: AGPL-3.0-only
// 下单规则（步长、最小最大数量、最小金额），读自下单那个环境自己的 exchangeInfo：模拟交易和实盘的规则不一定一样。
// 出处：binance-spot-api-docs 的 filters.md；合约的 exchangeInfo 页（最小金额在 MIN_NOTIONAL.notional）。
import type { OrderRules } from '../../async-venue.ts'
import { refFrom } from './mapping.ts'
import type { BinanceProduct } from '../symbols.ts'

export type BinanceRules = OrderRules & { base: string; quote: string }
export type RulesBook = {
  all(): Promise<ReadonlyMap<string, BinanceRules>>
  /** 不等：还没读到是 loading（顺便去读）。 */
  now(instrument: string): BinanceRules | null | 'loading'
}

type Filter = Record<string, string | undefined> & { filterType?: string }
type SymbolRaw = { symbol: string; baseAsset: string; quoteAsset: string; filters?: Filter[] }

/** 读失败以后隔这么久才再读：下单被拒时用户会连点。 */
const RETRY_MS = 2_000

function rulesOf(raw: SymbolRaw, product: BinanceProduct): BinanceRules {
  const filter = (type: string) => raw.filters?.find((item) => item.filterType === type)
  const lot = filter('LOT_SIZE')
  const market = filter('MARKET_LOT_SIZE')
  const minimum =
    filter('NOTIONAL')?.minNotional ?? filter('MIN_NOTIONAL')?.minNotional ?? filter('MIN_NOTIONAL')?.notional
  const some = (value: string | undefined) => (Number(value) > 0 ? value : undefined)
  const entries = {
    qtyStep: some(lot?.stepSize),
    minQty: some(lot?.minQty),
    maxQty: some(lot?.maxQty),
    marketStep: some(market?.stepSize),
    marketMax: some(market?.maxQty),
    minNotional: some(minimum),
  }
  return {
    kind: product,
    base: raw.baseAsset,
    quote: raw.quoteAsset,
    ...Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined)),
  }
}

/** exchangeInfo 里现给的每分钟权重上限；没写是 null。 */
export function weightLimitOf(body: unknown): number | null {
  const { rateLimits = [] } = body as {
    rateLimits?: { rateLimitType: string; interval: string; intervalNum: number; limit: number }[]
  }
  const found = rateLimits.find(
    (row) => row.rateLimitType === 'REQUEST_WEIGHT' && row.interval === 'MINUTE' && row.intervalNum === 1,
  )
  return found?.limit ?? null
}

export function createRulesBook(
  load: (product: BinanceProduct) => Promise<unknown>,
  log: (message: string, error?: unknown) => void,
): RulesBook {
  let loaded: ReadonlyMap<string, BinanceRules> | null = null
  let loading: Promise<ReadonlyMap<string, BinanceRules>> | null = null
  let failedAt = 0
  const all = () =>
    (loading ??= Promise.all(
      (['spot', 'perp'] as const).map(async (product) => ({ product, body: await load(product) })),
    )
      .then((parts) => {
        const found = new Map<string, BinanceRules>()
        for (const { product, body } of parts)
          for (const raw of (body as { symbols: SymbolRaw[] }).symbols) {
            const ref = refFrom(product, raw.symbol)
            if (ref) found.set(ref, rulesOf(raw, product))
          }
        return (loaded = found)
      })
      .catch((error: unknown) => {
        loading = null
        failedAt = Date.now()
        throw error
      }))
  return {
    all,
    now(instrument) {
      if (loaded) return loaded.get(instrument) ?? null
      if (Date.now() - failedAt > RETRY_MS) all().catch((error: unknown) => log('exchangeInfo', error))
      return 'loading'
    },
  }
}
