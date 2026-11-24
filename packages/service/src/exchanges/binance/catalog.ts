// SPDX-License-Identifier: AGPL-3.0-only
// 品种目录：币安 exchangeInfo → Instrument。放哪些：现货里状态是 TRADING 且允许现货交易的全部交易对，U 本位里状态是 TRADING 的全部加密货币永续
// （交割合约、股票 / 商品类永续这一版不收）。选「全部」而不是「成交额前 N 个」的理由：搜索框本来就按成交额排序、按输入过滤（searchInstruments），
// 前 N 个会把用户要找的小币种藏起来；全部大约两千个，一次拉下来的 JSON 不到 1 MB，目录缓存 30 分钟（交易对上下架没那么快）。
// 一个产品拉失败（比如 U 本位被地区限制、现货可以）不拖垮另一个：能拿到的先给，全拿不到才报错。

import type { Instrument } from '@katanaview/market/instruments'
import { DEFAULT_WEIGHT_LIMIT, REST_PATHS, WEIGHT_HEADROOM, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError } from './rest.ts'
import { parseRef, toInstrument, type BinanceProduct } from './symbols.ts'

/** 目录缓存多久。 */
export const CATALOG_TTL_MS = 30 * 60_000

export type Catalog = {
  /** 全部品种（两个产品，拿得到的）；都拿不到抛错。 */
  all(signal?: AbortSignal): Promise<Instrument[]>
  /** 这个 ref 是币安现在能交易的品种吗（目录里有）。 */
  has(ref: string, signal?: AbortSignal): Promise<boolean>
  /** 某个产品的目录；拉失败时抛错。 */
  of(product: BinanceProduct, signal?: AbortSignal): Promise<readonly Instrument[]>
}

type Entry = { at: number; list: readonly Instrument[]; refs: ReadonlySet<string> }

export function createCatalog(markets: Record<BinanceProduct, Market>, now: () => number = Date.now): Catalog {
  const cached = new Map<BinanceProduct, Entry>()
  const loading = new Map<BinanceProduct, Promise<Entry>>()

  async function fetchProduct(product: BinanceProduct): Promise<Entry> {
    const market = markets[product]
    const query = product === 'spot' ? { showPermissionSets: 'false', symbolStatus: 'TRADING' } : {}
    const body = (await market.rest.get(REST_PATHS[product].exchangeInfo, query, weights.exchangeInfo(product))) as {
      symbols?: unknown
      rateLimits?: unknown
    }
    if (!Array.isArray(body.symbols)) throw new BinanceError('format', '币安的 exchangeInfo 里没有 symbols')
    // 交易所自己报的权重上限比我们写死的准（会调整）。
    const weight = Array.isArray(body.rateLimits)
      ? (body.rateLimits as { rateLimitType?: string; interval?: string; intervalNum?: number; limit?: number }[]).find(
          (item) => item.rateLimitType === 'REQUEST_WEIGHT' && item.interval === 'MINUTE' && item.intervalNum === 1,
        )
      : undefined
    if (weight && typeof weight.limit === 'number' && weight.limit > 0)
      market.rest.limiter.setCapacity(Math.floor(weight.limit * WEIGHT_HEADROOM))
    else market.rest.limiter.setCapacity(Math.floor(DEFAULT_WEIGHT_LIMIT[product] * WEIGHT_HEADROOM))
    const list = (body.symbols as Record<string, unknown>[]).flatMap((raw) => toInstrument(raw, product) ?? [])
    return { at: now(), list, refs: new Set(list.map((item) => item.ref)) }
  }

  async function entry(product: BinanceProduct, signal?: AbortSignal): Promise<Entry> {
    signal?.throwIfAborted()
    const hit = cached.get(product)
    if (hit && now() - hit.at < CATALOG_TTL_MS) return hit
    let pending = loading.get(product)
    if (!pending) {
      // 取消的是等它的人，不是这次拉取本身（别的调用方还在等同一个结果）。
      pending = fetchProduct(product).then(
        (loaded) => {
          cached.set(product, loaded)
          loading.delete(product)
          return loaded
        },
        (error: unknown) => {
          loading.delete(product)
          // 刷新失败时，旧的目录比没有强。
          if (hit) return hit
          throw error
        },
      )
      loading.set(product, pending)
    }
    return pending
  }

  return {
    async all(signal) {
      const results = await Promise.allSettled([entry('spot', signal), entry('perp', signal)])
      const list = results.flatMap((result) => (result.status === 'fulfilled' ? result.value.list : []))
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (list.length === 0 && failed) throw failed.reason
      return [...list]
    },
    async has(ref, signal) {
      const parsed = parseRef(ref)
      if (!parsed) return false
      return (await entry(parsed.product, signal)).refs.has(ref)
    },
    async of(product, signal) {
      return (await entry(product, signal)).list
    },
  }
}
