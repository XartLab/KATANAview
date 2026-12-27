// SPDX-License-Identifier: AGPL-3.0-only
// 24 小时行情（Quote24h）：最新价、涨跌幅、成交额；永续再加资金费率和持仓量。
// - 启动：REST ticker/24hr 一次取全部品种（现货 type=MINI，权重 80；U 本位权重 40）。
// - 实时：!miniTicker@arr（全市场只推有变化的，1 秒一次）；永续再订 !markPrice@arr（全市场标记价与资金费率，3 秒一次）。
//   这两条流只在有人订行情时才开，订阅者按自己要的 ref 过滤。
// - 持仓量：币安没有全市场的持仓量流，只有按品种的 REST（openInterest，权重 1）。只对被订阅的永续每 30 秒轮询一次（最多 50 个，超出的没有持仓量），
//   返回的是基础币数量，乘标记价换成计价货币（Quote24h.openInterest 的口径）。
// 断流：最新价的流断了就报给订阅者（onStatus），断着的时候什么都不推，手上那份价作废；连回来先用 REST 重取一遍再推。
//   标记价流、持仓量轮询也会带着 last 一起推，所以按「这个品种的最新价还算不算数」（fresh）拦，不只看哪条流来的。
// 标记价（永续，来自 !markPrice@arr 的 p）：折算持仓量，也作为 Quote24h.markPrice 给出（界面暂时还没有用它的地方）；现货没有标记价，不给。

import type { Quote24h } from '@katanaview/market/instruments'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { textOf, type Text } from '@katanaview/market/wire/message'
import { REST_PATHS, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError } from './rest.ts'
import { parseRef, refOf, type BinanceProduct } from './symbols.ts'
import { streamName } from './streams.ts'
import type { StreamListener } from './stream-hub.ts'

export const OPEN_INTEREST_POLL_MS = 30_000
export const OPEN_INTEREST_MAX_SYMBOLS = 50
/** 内存里的行情超过这么久没更新（流没开）就在订阅时重取一遍。 */
const STALE_MS = 60_000

type Ticker = {
  symbol?: unknown
  c?: unknown
  o?: unknown
  q?: unknown
  lastPrice?: unknown
  openPrice?: unknown
  quoteVolume?: unknown
  /** 交易所时间（毫秒）：流里是事件时间 E，REST 是 closeTime。 */
  E?: unknown
  closeTime?: unknown
}

const num = (value: unknown): number | null => {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}

/** 涨跌幅（百分数）：(最新 − 24 小时前的开盘) / 开盘。开盘为 0（新上市没成交）算不出，给 0。 */
const percent = (last: number, open: number) => (open > 0 ? ((last - open) / open) * 100 : 0)

export type Quotes = {
  /** REST 取全部品种的行情放进内存；拿不到的产品跳过，都拿不到抛错。 */
  load(signal?: AbortSignal): Promise<void>
  snapshot(): Map<string, Quote24h>
  subscribe(
    refs: readonly string[],
    onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void,
    onStatus?: ServedStatusListener,
  ): () => void
}

export function createQuotes(
  markets: Record<BinanceProduct, Market>,
  options: { now?: () => number; log?: (message: string, error?: unknown) => void; pollMs?: number } = {},
): Quotes {
  const now = options.now ?? Date.now
  const pollMs = options.pollMs ?? OPEN_INTEREST_POLL_MS
  const board = new Map<string, Quote24h>()
  const marks = new Map<string, number>()
  const openInterestBase = new Map<string, number>()
  type Sub = { refs: ReadonlySet<string>; onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void }
  const subs = new Set<Sub>()
  /**
   * 每个品种手上的价是交易所什么时间的（at，没给是 null）、第几号来的（from：REST 按发出请求时的号、流按收到时的号）。
   * 新旧先比交易所时间；有一边没有、或一样，才比号。旧的后到不许盖掉新的（REST 可能挂很久才回来，流也可能迟到）。
   */
  const priced = new Map<string, { at: number | null; from: number }>()
  const olderThanHeld = (ref: string, at: number | null, from: number): boolean => {
    const held = priced.get(ref)
    if (!held) return false
    return at !== null && held.at !== null && at !== held.at ? at < held.at : from < held.from
  }
  let sequence = 0
  /** 每个产品各记各的：一个取到了不能让另一个的旧价也算新的。epoch 每次作废加一，作废之前发出的请求回来不算现价。 */
  const loads: Record<
    BinanceProduct,
    { epoch: number; at: number; running?: { epoch: number; done: Promise<Set<string>> } }
  > = {
    spot: { epoch: 0, at: 0 },
    perp: { epoch: 0, at: 0 },
  }
  /** 最新价还算数的品种：REST 刚取的、或流里推来以后没断过的。snapshot（品种目录）不看它。 */
  const fresh = new Set<string>()
  /** 最新价的流正断着的产品，值是原因。 */
  const broken = new Map<BinanceProduct, Text>()
  const productOf = (ref: string): BinanceProduct => (parseRef(ref)?.product === 'perp' ? 'perp' : 'spot')
  const expire = (product: BinanceProduct) => {
    loads[product].epoch++
    for (const ref of fresh) if (productOf(ref) === product) fresh.delete(ref)
  }
  /** 这个产品有没有人在订（except 不算）：有人订流才开着。 */
  const wanted = (product: BinanceProduct, except?: Sub) =>
    [...subs].some((sub) => sub !== except && [...sub.refs].some((ref) => productOf(ref) === product))
  /** 能当现价推出去的行情。 */
  const current = (ref: string): Quote24h | undefined =>
    fresh.has(ref) && !broken.has(productOf(ref)) ? board.get(ref) : undefined
  // 持仓量轮询器：整个 createQuotes 共用一个，随第一个 / 最后一个含永续的订阅者启停；每个品种一轮只请求一次。
  let perpSubs = 0
  let oiTimer: ReturnType<typeof setInterval> | undefined
  const oiInFlight = new Set<string>()

  const perpOf = (refs: Iterable<string>): Set<string> => {
    const symbols = new Set<string>()
    for (const ref of refs) {
      const parsed = parseRef(ref)
      if (parsed?.product === 'perp') symbols.add(parsed.symbol)
    }
    return symbols
  }

  /** 当前所有订阅者里被订的永续（合起来，最多 50 个）。 */
  const wantedPerps = (): string[] => {
    const symbols = new Set<string>()
    for (const each of subs) for (const symbol of perpOf(each.refs)) symbols.add(symbol)
    return [...symbols].slice(0, OPEN_INTEREST_MAX_SYMBOLS)
  }

  async function pollOpenInterest(symbols: readonly string[]) {
    const changed = new Set<string>()
    for (const symbol of symbols) {
      if (perpSubs === 0) return
      if (oiInFlight.has(symbol)) continue
      oiInFlight.add(symbol)
      try {
        const body = (await markets.perp.rest.get(REST_PATHS.perp.openInterest!, { symbol }, weights.openInterest)) as {
          openInterest?: unknown
        }
        const amount = num(body.openInterest)
        if (amount === null) continue
        openInterestBase.set(symbol, amount)
        if (board.has(refOf('perp', symbol))) {
          withInterest(symbol)
          changed.add(refOf('perp', symbol))
        }
      } catch (error) {
        // 限频、封禁时别逼它：本轮到此为止，下一轮再试。
        options.log?.('持仓量没取到', error)
        if (error instanceof BinanceError && ['rate_limited', 'banned', 'blocked'].includes(error.kind)) break
      } finally {
        oiInFlight.delete(symbol)
      }
    }
    if (perpSubs > 0) notify(changed)
  }

  const notify = (changed: Set<string>) => {
    if (changed.size === 0) return
    // 拷贝一份再遍历：回调里可能增删订阅者。
    for (const sub of Array.from(subs)) {
      const out = new Map<string, Quote24h>()
      for (const ref of changed) {
        const quote = current(ref)
        if (quote && sub.refs.has(ref)) out.set(ref, quote)
      }
      if (out.size > 0) sub.onQuotes(out)
    }
  }

  const merge = (ref: string, patch: Partial<Quote24h>) => {
    const before = board.get(ref)
    const next = { last: 0, changePercent: 0, quoteVolume: 0, ...before, ...patch }
    board.set(ref, next)
    return next
  }

  /** 永续的持仓量折成计价货币：基础币数量 × 标记价（没有标记价用最新价）。 */
  const withInterest = (symbol: string) => {
    const ref = refOf('perp', symbol)
    const base = openInterestBase.get(symbol)
    const quote = board.get(ref)
    const price = marks.get(symbol) ?? quote?.last
    if (base !== undefined && quote && price !== undefined && price > 0) merge(ref, { openInterest: base * price })
  }

  /** from：这批价是第几号来的（见 priced）；live 为假时只进目录用的快照，不当现价。 */
  const applyTickers = (
    product: BinanceProduct,
    items: readonly Ticker[],
    shape: 'rest' | 'stream',
    from = ++sequence,
    live = true,
  ): Set<string> => {
    const changed = new Set<string>()
    for (const item of items) {
      const symbol = typeof item.symbol === 'string' ? item.symbol : (item as { s?: unknown }).s
      if (typeof symbol !== 'string') continue
      const last = num(shape === 'rest' ? item.lastPrice : item.c)
      const open = num(shape === 'rest' ? item.openPrice : item.o)
      const volume = num(shape === 'rest' ? item.quoteVolume : item.q)
      if (last === null || open === null || volume === null) continue
      const ref = refOf(product, symbol)
      const at = num(shape === 'rest' ? item.closeTime : item.E)
      if (olderThanHeld(ref, at, from)) {
        // 重取回来的还没有手上的新：手上那份就是现在的价，断流后没恢复的照样恢复（冷门品种不能干等流推）
        if (shape === 'stream' || !live || fresh.has(ref)) continue
      } else {
        priced.set(ref, { at, from })
        merge(ref, { last, changePercent: percent(last, open), quoteVolume: volume })
        if (product === 'perp') withInterest(symbol)
      }
      if (!live) continue
      fresh.add(ref)
      changed.add(ref)
    }
    return changed
  }

  const applyMarks = (items: readonly { E?: unknown; s?: unknown; p?: unknown; r?: unknown }[]): Set<string> => {
    const changed = new Set<string>()
    for (const item of items) {
      if (typeof item.s !== 'string') continue
      const mark = num(item.p)
      const funding = num(item.r)
      if (mark !== null) marks.set(item.s, mark)
      const ref = refOf('perp', item.s)
      // 还没有这个品种的行情（miniTicker 还没到）就先不建条目，免得出现 last 为 0 的假行情。
      if (!board.has(ref)) continue
      if (funding !== null) merge(ref, { fundingRate: funding })
      const at = num(item.E)
      if (mark !== null)
        merge(ref, { markPrice: mark, markTime: now(), ...(at === null ? {} : { markServerTime: at }) })
      withInterest(item.s)
      changed.add(ref)
    }
    return changed
  }

  /** 取一个产品的全部行情；同一个 epoch 里正在取的共用一趟。 */
  function loadProduct(product: BinanceProduct, signal?: AbortSignal): Promise<Set<string>> {
    const load = loads[product]
    if (load.running?.epoch === load.epoch) return load.running.done
    const running = { epoch: load.epoch, done: fetchProduct(product, load.epoch, signal) }
    load.running = running
    const clear = () => {
      if (load.running === running) delete load.running
    }
    running.done.then(clear, clear)
    return running.done
  }

  async function fetchProduct(product: BinanceProduct, epoch: number, signal?: AbortSignal): Promise<Set<string>> {
    const from = ++sequence
    const startedAt = now()
    const rest = markets[product].rest
    const body = await rest.get(
      REST_PATHS[product].ticker24hr,
      product === 'spot' ? { type: 'MINI' } : {},
      weights.ticker24hrAll(product),
      signal,
    )
    if (!Array.isArray(body)) throw new BinanceError('format', '币安的 24 小时行情不是数组')
    const live = loads[product].epoch === epoch
    if (live) loads[product].at = startedAt
    return applyTickers(product, body as Ticker[], 'rest', from, live)
  }

  const quotes: Quotes = {
    async load(signal) {
      const results = await Promise.allSettled([loadProduct('spot', signal), loadProduct('perp', signal)])
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failed && results.every((result) => result.status === 'rejected')) throw failed.reason
    },
    snapshot: () => new Map(board),
    subscribe(refs, onQuotes, onStatus) {
      const sub: Sub = { refs: new Set(refs), onQuotes }
      subs.add(sub)
      const stops: (() => void)[] = []
      let closed = false
      const products = new Set<BinanceProduct>()
      for (const ref of refs) products.add(productOf(ref))
      const reason = [...products].map((product) => broken.get(product)).find((text) => text !== undefined)
      if (reason !== undefined) onStatus?.(false, reason)

      const listener = (product: BinanceProduct, kind: 'tickers' | 'marks'): StreamListener => ({
        message(data) {
          if (!Array.isArray(data)) return
          notify(kind === 'tickers' ? applyTickers(product, data as Ticker[], 'stream') : applyMarks(data))
        },
        up() {
          if (kind !== 'tickers') return
          if (broken.has(product)) {
            // 断开期间的价不算数，重取一遍；冷门品种很久才有一笔，不能干等流推
            broken.delete(product)
            expire(product)
            loadProduct(product).then(notify, (error: unknown) => options.log?.('24 小时行情没取到', error))
          }
          if (![...products].some((each) => broken.has(each))) onStatus?.(true)
        },
        down(reason) {
          options.log?.(`行情流断了：${textOf(reason)}`)
          if (kind !== 'tickers') return
          broken.set(product, reason)
          expire(product)
          onStatus?.(false, reason)
        },
      })
      for (const product of products) {
        const hub = markets[product].stream('market')
        stops.push(hub.subscribe(streamName.allMiniTickers, listener(product, 'tickers')))
        if (product === 'perp') stops.push(hub.subscribe(streamName.allMarkPrices, listener(product, 'marks')))
      }
      if (products.has('perp')) {
        perpSubs++
        if (perpSubs === 1) {
          oiTimer = setInterval(() => void pollOpenInterest(wantedPerps()), pollMs)
          oiTimer.unref()
        }
        // 新订阅者要的永续里还没有持仓量的先取一遍，别等下一轮；已经有的、正在取的不重复请求。
        void pollOpenInterest(
          wantedPerps().filter((symbol) => perpOf(refs).has(symbol) && !openInterestBase.has(symbol)),
        )
        stops.push(() => {
          if (--perpSubs === 0) {
            clearInterval(oiTimer)
            oiTimer = undefined
          }
        })
      }

      // 先给手上有的（目录那一趟 REST 的结果），行情太旧或还没有就先取一遍再给；流上来以后有变化就推。
      void (async () => {
        await Promise.all(
          [...products].map(async (product) => {
            const old = now() - loads[product].at > STALE_MS
            if (!old && refs.every((ref) => productOf(ref) !== product || fresh.has(ref))) return
            // 太旧又没有别人在订（流关着，没人更新）：手上的不算数，重取不到就不给
            if (old && !wanted(product, sub)) expire(product)
            try {
              await loadProduct(product)
            } catch (error) {
              options.log?.('24 小时行情没取到', error)
            }
          }),
        )
        if (closed) return
        const first = new Map<string, Quote24h>()
        for (const ref of sub.refs) {
          const quote = current(ref)
          if (quote) first.set(ref, quote)
        }
        if (first.size > 0) onQuotes(first)
      })()

      return () => {
        closed = true
        subs.delete(sub)
        for (const stop of stops) stop()
        // 没人订了，流跟着关：手上的价没人更新了，不算数；断没断的记录也清掉，下次订阅从头算
        for (const product of products) {
          if (wanted(product)) continue
          broken.delete(product)
          expire(product)
        }
      }
    },
  }
  return quotes
}
