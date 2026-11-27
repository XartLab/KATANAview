// SPDX-License-Identifier: AGPL-3.0-only
// U 本位永续的资金费率与持仓量历史，标准数据集 crypto.funding 与 crypto.openInterest（#1995 M5）。
//
// 出处（2026-11-15 读 developers.binance.com 的 USDⓈ-M Futures 文档；云端连不上 fapi.binance.com，451，所以没有在真接口上核对，
// 形状按文档与已有的 premiumIndex 样本，待用户在自己电脑上核对）：
// - GET /fapi/v1/fundingRate：symbol、startTime、endTime（毫秒，都含）、limit（默认 100，最大 1000）；升序；时间范围里不止 limit 条时
//   从 startTime 起给 limit 条；响应 {symbol, fundingRate（小数字符串）, fundingTime, markPrice, rateType}。与 fundingInfo 共用 500 次 / 5 分钟 / IP。
//   不给时间范围时返回最近 200 条（2026-11-15 读，与 limit 默认值的写法不一致），所以我们总是给 startTime。
// - GET /fapi/v1/premiumIndex（带 symbol）：lastFundingRate（当前这一期的费率）、nextFundingTime（下次结算，毫秒）。
// - GET /futures/data/openInterestHist：symbol、period（5m、15m、30m、1h、2h、4h、6h、12h、1d）、limit（默认 30，最大 500）、startTime、endTime；
//   只提供最近 1 个月；没成交的时段没有记录、不回补；响应 {symbol, sumOpenInterest（基础币）, sumOpenInterestValue（美元价值）, timestamp（这一段的结束，毫秒）}；
//   IP 权重 0，单独限 1000 次 / 5 分钟 / IP（2026-11-15 读 developers.binance.com；真接口仍没核对）。
// 强平没有历史接口：只能靠实时流累积（liquidations.ts）。
//
// 取回的并进本机存档（derivatives-store.ts）：币安只给最近 1 个月的持仓量，存档把取到过的留下，所以图上能往回看到的比一个月长（取过的才有）。

import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST } from '@katanaview/market/wire/crypto'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { OpenInterestPeriod } from '@katanaview/market/wire/crypto'
import { mergeRows, type DerivativesStore, type DerivRow } from '../derivatives-store.ts'
import { createLimiter } from '../limiter.ts'
import { REST_PATHS, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError } from './rest.ts'
import { failed } from './tickers.ts'
import { parseRef, type BinanceProduct } from './symbols.ts'

const PROVIDER = 'binance'
const DAY = 86_400_000

/** 资金费率一次请求的条数上限（文档：最大 1000）。 */
const FUNDING_PAGE = 1000
/** 持仓量一次请求的条数上限（文档：最大 500）。 */
const OI_PAGE = 500
/**
 * 一次查询最多翻几页：资金费率 5 页 = 5000 期（8 小时一期是 5 年多）；持仓量 20 页 = 10000 个点，5 分钟周期够一个月（8640 个点）。
 * 翻到上限还没收全就在来源里写明 incomplete，不静默截断。
 */
const MAX_PAGES = { funding: 5, oi: 20 }
/**
 * 币安持仓量历史「只提供最近 1 个月」（文档原话，2026-11-15 读）：一个月是 28 到 31 天，起点早于接口认的范围会被拒绝（整个数据集抛错），
 * 所以收到 29 天，请求的起点不早于它。真接口上的确切天数待核对，测量票 #2008。
 */
const OI_REACH_MS = 29 * DAY
/**
 * 两个历史接口各自的独立限制（2026-11-15 读文档）：fundingRate 与 fundingInfo 共用 500 次 / 5 分钟，openInterestHist 1000 次 / 5 分钟；
 * 各留 20% 余量。不走共用的权重池，免得突发取数把 K 线请求排到后面。
 */
const FUNDING_BUDGET = { capacity: 400, windowMs: 5 * 60_000 }
const OI_BUDGET = { capacity: 800, windowMs: 5 * 60_000 }
/**
 * 存档已盖住时，下一期（premiumIndex 的 nextFundingTime）离存档最后一条不超过这么久，就说明两者之间没有漏掉的一期，不必再问历史接口
 * （每分钟刷新时 99% 的请求都是空的）：结算间隔最长 8 小时（币安常规间隔，2026-11-15 读；结算间隔会按品种调整，间隔变短时
 * 漏掉的一期要等下次翻历史才补上，测量票 #2008 看实际间隔）。
 */
const FUNDING_SKIP_GAP_MS = 8 * 3_600_000
/** 没给 from 时：资金费率取最近 30 天（约 90 期）；持仓量取最近 1 天。 */
const DEFAULT_FUNDING_SPAN = 30 * DAY
const DEFAULT_OI_SPAN = DAY
/** 当前这一期（premiumIndex）缓存多久：它每 3 秒才变一次（!markPrice@arr 的更新速度），几个面板一起看也只问一次。 */
const NOW_TTL_MS = 5000

const PERIODS: Record<OpenInterestPeriod, string> = {
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  H2: '2h',
  H4: '4h',
}

const num = (value: unknown): number | null => {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}

/** 先在这个接口自己的限频器里排队，再发请求。 */
const limited = async <T>(limiter: ReturnType<typeof createLimiter>, signal: AbortSignal, run: () => Promise<T>) => {
  await limiter.acquire(1, signal)
  return run()
}

const rowsOf = (body: unknown, what: string): Record<string, unknown>[] => {
  if (!Array.isArray(body)) throw new BinanceError('format', `币安的${what}不是数组`)
  return body as Record<string, unknown>[]
}

export type Derivatives = ((
  dataset: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<DatasetTable>) & {
  queuedRequests(): { scope: 'funding-history' | 'oi-history'; queued: number }[]
}
export type DerivativesService = Derivatives & {
  queuedRequests(): { scope: 'funding-history' | 'oi-history'; queued: number }[]
}

export function createDerivatives(
  markets: Record<BinanceProduct, Market>,
  store: DerivativesStore,
  now: () => number = Date.now,
): DerivativesService {
  const perp = markets.perp
  const fundingLimiter = createLimiter({ ...FUNDING_BUDGET, now })
  const oiLimiter = createLimiter({ ...OI_BUDGET, now })
  const current = new Map<string, { at: number; next: Promise<{ rate: number; next: number } | null> }>()

  const perpSymbol = (symbol: string): string => {
    const at = parseRef(symbol)
    if (!at) throw new WireError('not_found', `不是币安的品种：${symbol}`)
    if (at.product !== 'perp') throw new WireError('invalid_request', `${symbol} 是现货，没有资金费率与持仓量`)
    return at.symbol
  }

  /** 翻页取：fetchPage(from) 给从 from 起的一页（升序），满页就从最后一条之后接着翻。 */
  async function pages(
    from: number,
    to: number,
    pageSize: number,
    maxPages: number,
    fetchPage: (from: number) => Promise<DerivRow[]>,
  ): Promise<{ rows: DerivRow[]; incomplete: boolean }> {
    const rows: DerivRow[] = []
    let cursor = from
    for (let page = 0; page < maxPages; page++) {
      const got = (await fetchPage(cursor)).filter((row) => row.time <= to)
      rows.push(...got)
      if (got.length < pageSize) return { rows, incomplete: false }
      cursor = got[got.length - 1]!.time + 1
      if (cursor > to) return { rows, incomplete: false }
    }
    return { rows, incomplete: true }
  }

  async function nextPeriod(symbol: string, signal: AbortSignal) {
    const cached = current.get(symbol)
    if (cached && now() - cached.at < NOW_TTL_MS) return cached.next
    const next = perp.rest.get(REST_PATHS.perp.premiumIndex!, { symbol }, weights.premiumIndex, signal).then((body) => {
      const item = (Array.isArray(body) ? body[0] : body) as { lastFundingRate?: unknown; nextFundingTime?: unknown }
      const rate = num(item?.lastFundingRate)
      const time = num(item?.nextFundingTime)
      return rate === null || time === null || time <= 0 ? null : { rate: rate * 100, next: time }
    })
    current.set(symbol, { at: now(), next })
    // 失败的不缓存：下一个请求重试。
    next.catch(() => current.delete(symbol))
    return next
  }

  async function funding(params: Record<string, unknown>, signal: AbortSignal): Promise<DatasetTable> {
    const parsed = CRYPTO_FUNDING.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', 'crypto.funding 要 symbol，from、to 是毫秒')
    const { symbol: ref } = parsed.data
    const symbol = perpSymbol(ref)
    const at = now()
    const to = parsed.data.to ?? at
    const from = parsed.data.from ?? to - DEFAULT_FUNDING_SPAN
    if (parsed.data.upcomingOnly) {
      const upcoming = await nextPeriod(symbol, signal)
      return table(
        CRYPTO_FUNDING.id,
        upcoming ? [{ time: upcoming.next, fundingRate: upcoming.rate, settled: false }] : [],
        at,
      )
    }
    const stored = await store.read('funding', ref)
    // 存档已经盖住起点：只补最后一条之后的；没盖住就整段取。
    const covered = stored.length > 0 && stored[0]!.time <= from
    const start = covered ? stored[stored.length - 1]!.time + 1 : from
    const peek = covered ? await nextPeriod(symbol, signal).catch(() => null) : null
    const fresh = peek !== null && peek.next > at && peek.next - stored[stored.length - 1]!.time <= FUNDING_SKIP_GAP_MS
    const got =
      start > to || fresh
        ? { rows: [] as DerivRow[], incomplete: false }
        : await pages(start, to, FUNDING_PAGE, MAX_PAGES.funding, async (cursor) =>
            rowsOf(
              await limited(fundingLimiter, signal, () =>
                perp.rest.get(
                  REST_PATHS.perp.fundingRate!,
                  { symbol, startTime: cursor, endTime: to, limit: FUNDING_PAGE },
                  weights.fundingRate,
                  signal,
                ),
              ),
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进错误原因的标签，服务端错误原文不翻译
              '资金费率历史',
            ).flatMap((item) => {
              const time = num(item.fundingTime)
              const rate = num(item.fundingRate)
              return time === null || rate === null ? [] : [{ time, rate: rate * 100 }]
            }),
          )
    if (got.rows.length > 0) await store.merge('funding', ref, got.rows)
    const history = mergeRows(stored, got.rows).filter((row) => row.time >= from && row.time <= to)
    const rows: DatasetRow[] = history.map((row) => ({ time: row.time, fundingRate: row.rate ?? null, settled: true }))
    // 下一期：取不到不拖垮历史（少一行，界面显示没有倒计时）。
    const upcoming = to >= at ? await nextPeriod(symbol, signal).catch(() => null) : null
    if (upcoming) rows.push({ time: upcoming.next, fundingRate: upcoming.rate, settled: false })
    return table(CRYPTO_FUNDING.id, rows, at, got.incomplete ? 'Funding history reached the page limit' : undefined)
  }

  async function openInterest(params: Record<string, unknown>, signal: AbortSignal): Promise<DatasetTable> {
    const parsed = CRYPTO_OPEN_INTEREST.params.safeParse(params)
    if (!parsed.success)
      throw new WireError('invalid_request', 'crypto.openInterest 要 symbol 与 period，from、to 是毫秒')
    const { symbol: ref, period } = parsed.data
    const symbol = perpSymbol(ref)
    const at = now()
    const to = parsed.data.to ?? at
    const from = parsed.data.from ?? to - DEFAULT_OI_SPAN
    const kind = `oi-${period}`
    const stored = await store.read(kind, ref)
    // 接口只有最近一个月：起点早于它的部分只能靠存档；取的起点夹到可取范围里。
    const reach = at - OI_REACH_MS
    const covered = stored.length > 0 && stored[0]!.time <= from
    const start = Math.max(covered ? stored[stored.length - 1]!.time + 1 : from, reach)
    const got =
      start > to
        ? { rows: [] as DerivRow[], incomplete: false }
        : await pages(start, to, OI_PAGE, MAX_PAGES.oi, async (cursor) =>
            rowsOf(
              await limited(oiLimiter, signal, () =>
                perp.rest.get(
                  REST_PATHS.perp.openInterestHist!,
                  { symbol, period: PERIODS[period], startTime: cursor, endTime: to, limit: OI_PAGE },
                  weights.openInterestHist,
                  signal,
                ),
              ),
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进错误原因的标签，服务端错误原文不翻译
              '持仓量历史',
            ).flatMap((item) => {
              const time = num(item.timestamp)
              const amount = num(item.sumOpenInterest)
              return time === null || amount === null ? [] : [{ time, amount, value: num(item.sumOpenInterestValue) }]
            }),
          )
    if (got.rows.length > 0) await store.merge(kind, ref, got.rows)
    const rows: DatasetRow[] = mergeRows(stored, got.rows)
      .filter((row) => row.time >= from && row.time <= to)
      .map((row) => ({ time: row.time, openInterest: row.amount ?? null, openInterestValue: row.value ?? null }))
    return table(
      CRYPTO_OPEN_INTEREST.id,
      rows,
      at,
      got.incomplete ? 'Open interest history reached the page limit' : undefined,
    )
  }

  const table = (dataset: string, rows: DatasetRow[], at: number, incomplete?: string): DatasetTable => ({
    dataset,
    asOf: at,
    availableAt: at,
    source: { provider: PROVIDER, fallback: false, ...(incomplete ? { incomplete } : {}) },
    rows,
  })

  return Object.assign(
    async (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => {
      signal.throwIfAborted()
      try {
        if (dataset === CRYPTO_FUNDING.id) return await funding(params, signal)
        if (dataset === CRYPTO_OPEN_INTEREST.id) return await openInterest(params, signal)
      } catch (error) {
        throw failed(error)
      }
      throw new WireError('not_found', `币安没有数据集 ${dataset}`)
    },
    {
      queuedRequests: () => [
        { scope: 'funding-history' as const, queued: fundingLimiter.state().queued },
        { scope: 'oi-history' as const, queued: oiLimiter.state().queued },
      ],
    },
  )
}
