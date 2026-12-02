// SPDX-License-Identifier: AGPL-3.0-only
// 全市场 24 小时行情，标准数据集 crypto.tickers（#705，筛选器的数据）：币安现货与 U 本位永续里以 USDT 计价、目录里有（正在交易）的品种，一行一个。
// - 一次取三张表：现货 ticker/24hr（type=MINI，带最高最低价）、U 本位 ticker/24hr、U 本位 premiumIndex（当前一期的资金费率 lastFundingRate）。
//   字段读自币安文档 binance-spot-api-docs rest-api.md「24hr ticker price change statistics」与 U 本位的「24hr Ticker」「Mark Price」两节（#705 调研，2026-10-26），
//   在真接口上没核对过（待核对）。
// - 资金费率币安给的是小数（0.0001 表示 0.01%），换成百分数，跟涨跌幅一个口径。
// - 权重：三张表合计 130（现货 80、U 本位 40 + 10，见 endpoints.ts）。筛选器能每 10 秒刷新一次，几个面板一起刷也只取一次：
//   结果缓存 10 秒，同时来的请求共用一次拉取。
// - 一个产品取不到（比如 U 本位被地区限制，跟目录、行情一样）不拖垮另一个：给拿得到的那半，表的来源写明缺了哪一半、为什么
//   （source.difference），不拿半个市场冒充全市场（决策记录 0005）；两个都取不到才报错。

import { CRYPTO_TICKERS } from '@katanaview/market/wire/crypto'
import { WireError, type ReasonCode } from '@katanaview/market/wire/protocol'
import { type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Catalog } from './catalog.ts'
import { REST_PATHS, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError } from './rest.ts'
import type { BinanceProduct } from './symbols.ts'

/** 结果缓存多久：筛选器最快的自动刷新档。 */
export const TICKERS_TTL_MS = 10_000

const PROVIDER = 'binance'

type Ticker = {
  symbol?: unknown
  lastPrice?: unknown
  openPrice?: unknown
  highPrice?: unknown
  lowPrice?: unknown
  quoteVolume?: unknown
}

const num = (value: unknown): number | null => {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}

const REASONS: Record<BinanceError['kind'], ReasonCode> = {
  rate_limited: 'error',
  banned: 'error',
  blocked: 'source_unsupported',
  api: 'error',
  server: 'error',
  network: 'disconnected',
  format: 'format_changed',
}

export const failed = (error: unknown): WireError => {
  if (error instanceof WireError) return error
  const text = error instanceof Error ? error.message : String(error)
  const code = error instanceof BinanceError ? REASONS[error.kind] : 'error'
  return new WireError('source_error', text, { code, text })
}

export type Tickers = (params: Record<string, unknown>, signal?: AbortSignal) => Promise<DatasetTable>

export function createTickers(
  markets: Record<BinanceProduct, Market>,
  catalog: Catalog,
  now: () => number = Date.now,
): Tickers {
  let cached: DatasetTable | null = null
  let loading: Promise<DatasetTable> | null = null

  const list = async (product: BinanceProduct): Promise<Ticker[]> => {
    const body = await markets[product].rest.get(
      REST_PATHS[product].ticker24hr,
      product === 'spot' ? { type: 'MINI' } : {},
      weights.ticker24hrAll(product),
    )
    if (!Array.isArray(body)) throw new BinanceError('format', '币安的 24 小时行情不是数组')
    return body as Ticker[]
  }

  /** 永续这一半：24 小时行情加资金费率，缺一张就算这一半取不到。 */
  const perpHalf = async (): Promise<{ items: Ticker[]; funding: Map<string, number> }> => {
    const [items, premium] = await Promise.all([
      list('perp'),
      markets.perp.rest.get(REST_PATHS.perp.premiumIndex!, {}, weights.premiumIndexAll),
    ])
    if (!Array.isArray(premium)) throw new BinanceError('format', '币安的资金费率不是数组')
    const funding = new Map<string, number>()
    for (const item of premium as { symbol?: unknown; lastFundingRate?: unknown }[]) {
      const rate = num(item.lastFundingRate)
      if (typeof item.symbol === 'string' && rate !== null) funding.set(item.symbol, rate * 100)
    }
    return { items, funding }
  }

  async function load(): Promise<DatasetTable> {
    // 目录也按产品分开拿：一个产品的目录拉不到，它那一半就缺，要跟行情缺一样写进来源，不能静默少一半。
    const [spot, perp, spotCatalog, perpCatalog] = await Promise.allSettled([
      list('spot'),
      perpHalf(),
      catalog.of('spot'),
      catalog.of('perp'),
    ])
    const lost: Record<BinanceProduct, PromiseRejectedResult | undefined> = {
      spot: [spot, spotCatalog].find((result) => result.status === 'rejected'),
      perp: [perp, perpCatalog].find((result) => result.status === 'rejected'),
    }
    if (lost.spot && lost.perp) throw lost.spot.reason
    const instruments = [spotCatalog, perpCatalog].flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [],
    )
    const funding = perp.status === 'fulfilled' ? perp.value.funding : new Map<string, number>()
    const tickers = { spot: new Map<string, Ticker>(), perp: new Map<string, Ticker>() }
    for (const [product, items] of [
      ['spot', spot.status === 'fulfilled' ? spot.value : []],
      ['perp', perp.status === 'fulfilled' ? perp.value.items : []],
    ] as const)
      for (const item of items) if (typeof item.symbol === 'string') tickers[product].set(item.symbol, item)
    const rows: DatasetRow[] = []
    for (const instrument of instruments) {
      const product = instrument.product === 'perp' ? 'perp' : 'spot'
      if (instrument.quote !== 'USDT') continue
      const ticker = tickers[product].get(instrument.symbol)
      const last = num(ticker?.lastPrice)
      const open = num(ticker?.openPrice)
      if (!ticker || last === null || open === null) continue
      rows.push({
        symbol: instrument.ref,
        base: instrument.base,
        product,
        last,
        // 新上市还没成交的开盘价是 0，算不出涨跌，留空（不写 0 冒充没涨没跌）。
        changePercent: open > 0 ? ((last - open) / open) * 100 : null,
        high: num(ticker.highPrice),
        low: num(ticker.lowPrice),
        quoteVolume: num(ticker.quoteVolume),
        fundingRate: product === 'perp' ? (funding.get(instrument.symbol) ?? null) : null,
      })
    }
    const at = now()
    // 缺的那一半写进来源（英文源文，决策记录 0034；原因是币安错误的原话）。
    const missing: [BinanceProduct, unknown] | null = lost.spot
      ? ['spot', lost.spot.reason]
      : lost.perp
        ? ['perp', lost.perp.reason]
        : null
    return {
      dataset: CRYPTO_TICKERS.id,
      asOf: at,
      availableAt: at,
      source: missing
        ? {
            provider: PROVIDER,
            fallback: true,
            difference: `No Binance ${missing[0]} rows: ${failed(missing[1]).message}`,
          }
        : { provider: PROVIDER, fallback: false },
      rows,
    }
  }

  return async (params, signal) => {
    if (!CRYPTO_TICKERS.params.safeParse(params).success) throw new WireError('invalid_request', '这个数据集不要参数')
    signal?.throwIfAborted()
    if (cached && now() - cached.asOf < TICKERS_TTL_MS) return cached
    // 取消的是等它的人，不是这次拉取本身（别的面板还在等同一个结果）。
    loading ??= load().then(
      (table) => {
        cached = table
        loading = null
        return table
      },
      (error: unknown) => {
        loading = null
        throw failed(error)
      },
    )
    return loading
  }
}
