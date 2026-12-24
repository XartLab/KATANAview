// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, BarsRequest, Trade, TradesRequest } from '@katanaview/chart/datafeed'
import type { ServedFeed } from './wire/source'
import { frameMs } from './frames'
import { createSharedRequests } from './shared-request'

// 历史行情的块缓存（#394 的 PR 5）：把一个能按时间取历史的数据源（交易所 REST）包一层，取过的历史按「块」存下来，
// 同一段第二次读不再发请求。放在 withHistoryReplay 里面（先缓存、再按回放时钟截），所以两个交易所共用，缓存里没有交易所的特例。
// 只认 Datafeed 的 getBars / getTrades 语义：时间在 [start, end] 里最近的最多 limit 条，升序。实时订阅与别的方法原样透传。
//
// - 块 = 一个固定的 UTC 时间段里的全部记录。K 线按周期定长（见 barsSpan），逐笔 5 分钟（见 TRADES_SPAN）。
// - 只有「已经过完」的块才存（过完 = 段尾 + 周期（K 线）+ settleMs 已经在现在之前）：存下来的块是不变的，只会读、不会改。
//   没过完的最新一块：存储实现了 refresh（本地仓库）就交给它接上最新的数据；没有就透传给数据源，不留任何东西。
// - 一个块要么整块取全再存，要么不存：不存半块。「取全」只看翻页翻到底；数据源自己的柱可能有缺（A 股分钟线上游残缺），
//   包装时给 accept 让调用方按自己的口径再查一遍，对不上的不存（#3031）。同一块同时被几个请求要时合成一个在途请求（全部请求都放弃了才中止它）。
// - 存储是可换的 HistoryStore（磁盘实现在 packages/service，这个包不碰 Node）；不给存储就只有内存里的热缓存（总量有上限，LRU），行为同样正确。
// - 读到的块里的对象是共享的：调用方只能读，不能改。

/** 块的身份。段是 [start, end)，毫秒（UTC 对齐）。逐笔没有周期，interval 是 '-'。 */
export type HistoryChunkId = {
  source: string
  symbol: string
  dataset: 'bars' | 'trades'
  interval: string
  start: number
  end: number
}

/** 块的持久化。read 读不到、格式不认、校验不对都回 null（由存储自己清掉坏块）；write 失败抛错（缓存只记日志，不影响读数据）。 */
export type HistoryStore = {
  read(id: HistoryChunkId): Promise<readonly (Bar | Trade)[] | null>
  write(id: HistoryChunkId, rows: readonly (Bar | Trade)[]): Promise<void>
  /**
   * 还没过完的最新一块（可选，只有 K 线用）：存储自己决定怎么接上最新的数据——本地仓库读已存的、只向数据源要缺的那一段、把最后一根（可能没收完）
   * 存成暂定的、下次再取时替换它（Warehouse.update，决策记录 0045）。fetch 取 [start, end) 的全部 K 线（毫秒，升序，已经翻页取全）。
   * 回整块 [id.start, id.end) 里现在有的 K 线；回 null 是「这块我接不上」（缺了更早的一段、装不下、只读……），缓存改为直接问数据源。
   * 抛错也当 null 处理（记日志）：数据源断了的话，直接问也会抛，原因照旧上报。
   */
  refresh?(
    id: HistoryChunkId,
    fetch: (start: number, end: number) => Promise<readonly Bar[]>,
  ): Promise<readonly Bar[] | null>
}

export type HistoryCacheOptions = {
  /** 不给 = 只用内存。 */
  store?: HistoryStore
  /** 内存里最多放多少条记录（K 线与逐笔合计）；超了淘汰最久没读的块。默认 40 万条。 */
  memoryRows?: number
  /** 段过完以后再等多久才当它定下来（交易所的历史接口会晚几秒落库）。默认 2 分钟。 */
  settleMs?: number
  /** 墙钟（测试注入）。 */
  wall?: () => number
  log?: (message: string, error?: unknown) => void
}

/**
 * 取回来的整块收不收：回 null 是收（写进存储与热缓存）；回一句原因是不收（这一块照样交给请求方，只是不存，下次再问数据源），原因记日志。
 * 给了它的包装不走存储的 refresh（没过完的最新一块直接问数据源）：refresh 把半块存成暂定的，绕过了这道检查。
 */
export type HistoryChunkAccept = (id: HistoryChunkId, rows: readonly Bar[]) => string | null

export type HistoryWrapOptions = {
  /** K 线整块的检查（如 A 股分钟线按交易时段模板对根数，#3031）；不给就是取全了就收。 */
  accept?: HistoryChunkAccept
}

export type HistoryCache = {
  /** 包一个数据源：source 是数据源 id（块的身份之一，存储拿它分目录）。 */
  wrap(feed: ServedFeed, source: string, options?: HistoryWrapOptions): ServedFeed
  /** 丢掉内存里的热缓存（设置里清空历史缓存时，和存储一起清）。 */
  clearMemory(): void
}

const DAY = 86_400_000
const HOUR = 3_600_000
/**
 * 逐笔的块长。按「第一次取一块要发多少请求」定：币安 BTCUSDT 一天的归集成交可能上百万条（一页 1000），一小时一块要先发几百个请求才能给出第一笔，
 * 回放开头会卡很久；5 分钟一块把第一次的等待压在几十个请求以内，再往下文件太碎。一天 288 块。实际每块多少条没有实测，待核对。
 */
export const TRADES_SPAN = 5 * 60_000
/** 取整块时每页向数据源要多少条：小于两个交易所单次调用的上限（币安 K 线 2 万、逐笔 6 万；OKX 5000），所以「不满一页」就是取全了。 */
const PAGE = 4000
/** 一次请求最多碰多少个块（范围更大就透传，不缓存）。 */
const MAX_CHUNKS = 400
/** 没给 start 时往回最多找多少个块；找满了还不够 limit 就透传。 */
const LOOKBACK_CHUNKS = 16
const DEFAULT_MEMORY_ROWS = 400_000
const DEFAULT_SETTLE_MS = 120_000

/**
 * K 线的块长：周期要整除一天（否则 UTC 对齐的段切在一根柱中间），按周期大小取一天 / 一周 / 28 天，让一个块大约几十到几万行。
 * 不整除一天的周期（周、月、7 分钟这类）不缓存。
 */
function barsSpan(interval: string): { span: number; ms: number } | null {
  const ms = frameMs(interval)
  if (ms === null || ms <= 0 || DAY % ms !== 0) return null
  return { ms, span: ms < HOUR ? DAY : ms < DAY ? 7 * DAY : 28 * DAY }
}

/** 升序数组里时间落在 [lo, hi] 的那一段（二分）。 */
function between<T extends { time: number }>(rows: readonly T[], lo: number, hi: number): T[] {
  const first = lowerBound(rows, lo)
  const last = lowerBound(rows, hi + 1)
  return rows.slice(first, last)
}

function lowerBound<T extends { time: number }>(rows: readonly T[], time: number): number {
  let low = 0
  let high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

export function createHistoryCache(options: HistoryCacheOptions = {}): HistoryCache {
  const { store, log } = options
  const wall = options.wall ?? (() => Date.now())
  const settleMs = options.settleMs ?? DEFAULT_SETTLE_MS
  const memoryRows = options.memoryRows ?? DEFAULT_MEMORY_ROWS

  // 热缓存：Map 的插入顺序当 LRU（读到就删了重放到最后）。读磁盘块要解压、解码，回放每秒都读同一块，不能每次从磁盘来。
  const hot = new Map<string, readonly (Bar | Trade)[]>()
  let hotRows = 0
  const hotGet = (key: string) => {
    const found = hot.get(key)
    if (found) {
      hot.delete(key)
      hot.set(key, found)
    }
    return found
  }
  const hotPut = (key: string, rows: readonly (Bar | Trade)[]) => {
    const old = hot.get(key)
    if (old) hotRows -= old.length
    hot.delete(key)
    hot.set(key, rows)
    hotRows += rows.length
    // 最新放进去的这块不淘汰（它本身比上限大也留着，下一块来了再换）。
    for (const [oldKey, oldRows] of hot) {
      if (hotRows <= memoryRows || oldKey === key) break
      hot.delete(oldKey)
      hotRows -= oldRows.length
    }
  }

  /** 同一块同时要，只发一个；每个请求各自能放弃，全放弃了才真的中止。 */
  const shared = createSharedRequests<readonly (Bar | Trade)[]>()

  /** 一个已经过完的块：热缓存 → 存储 → 数据源（取全后存）。 */
  async function chunk<T extends Bar | Trade>(
    id: HistoryChunkId,
    fetchWhole: (signal: AbortSignal) => Promise<readonly T[]>,
    signal: AbortSignal,
    accept?: (rows: readonly T[]) => string | null,
  ): Promise<readonly T[]> {
    const key = `${id.source}\0${id.symbol}\0${id.dataset}\0${id.interval}\0${id.start}`
    const cached = hotGet(key)
    if (cached) return cached as readonly T[]
    const rows = await shared(
      key,
      async (inner) => {
        let found: readonly T[] | null = null
        if (store) {
          try {
            found = (await store.read(id)) as readonly T[] | null
          } catch (error) {
            log?.('历史缓存读不出来，改从数据源取', error)
          }
        }
        if (!found) {
          found = await fetchWhole(inner)
          const refused = accept?.(found) ?? null
          if (refused !== null) {
            log?.(`历史缓存不收这一块（${refused}）：${id.symbol} ${id.interval} ${new Date(id.start).toISOString()}`)
            return found
          }
          if (store) {
            try {
              await store.write(id, found)
            } catch (error) {
              log?.('历史缓存写不进去（这一块下次再取）', error)
            }
          }
        }
        hotPut(key, found)
        return found
      },
      signal,
    )
    return rows as readonly T[]
  }

  /**
   * 通用的读：把 [start, end] 切成块，从新到旧逐块取，够 limit 就停。
   * 没给 start 时往回最多找 LOOKBACK_CHUNKS 块，找不够 limit 不能断定更早的没有，整个请求透传。
   */
  async function read<T extends Bar | Trade>(args: {
    id: Omit<HistoryChunkId, 'start' | 'end'>
    span: number
    /** 段尾之后还要等多久这一块才算过完（K 线要等最后一根收盘）。 */
    tail: number
    start: number | undefined
    end: number
    limit: number
    signal: AbortSignal
    direct(start: number, end: number, limit: number): Promise<T[]>
    /** 没过完的最新一块交给存储接上（没有就不给）；回整块现有的记录，null 是接不上。 */
    refresh?(id: HistoryChunkId, signal: AbortSignal): Promise<readonly T[] | null>
    whole(id: HistoryChunkId, signal: AbortSignal): Promise<readonly T[]>
    /** 整块收不收（见 HistoryChunkAccept）。 */
    accept?(id: HistoryChunkId, rows: readonly T[]): string | null
    passthrough(): Promise<T[]>
  }): Promise<T[]> {
    const { span, start, end, limit, signal } = args
    const newest = Math.floor(end / span) * span
    const oldest = start === undefined ? newest - (LOOKBACK_CHUNKS - 1) * span : Math.floor(start / span) * span
    if ((newest - oldest) / span >= MAX_CHUNKS) return args.passthrough()
    const parts: T[][] = []
    let count = 0
    for (let from = newest; from >= oldest && from >= 0 && count < limit; from -= span) {
      const to = from + span
      const lo = Math.max(start ?? from, from)
      const hi = Math.min(end, to - 1)
      let rows: T[]
      if (to + args.tail + settleMs <= wall()) {
        const id: HistoryChunkId = { ...args.id, start: from, end: to }
        const accept = args.accept
        const check = accept ? (found: readonly T[]) => accept(id, found) : undefined
        rows = between((await chunk(id, (inner) => args.whole(id, inner), signal, check)) as readonly T[], lo, hi)
      } else {
        const id: HistoryChunkId = { ...args.id, start: from, end: to }
        const refreshed = args.refresh ? await args.refresh(id, signal) : null
        rows = refreshed ? between(refreshed, lo, hi) : await args.direct(lo, hi, limit - count)
      }
      signal.throwIfAborted()
      parts.unshift(rows)
      count += rows.length
    }
    if (start === undefined && count < limit) return args.passthrough()
    const all = parts.flat()
    return all.length > limit ? all.slice(all.length - limit) : all
  }

  async function wholeBars(feed: ServedFeed, id: HistoryChunkId, signal: AbortSignal): Promise<Bar[]> {
    const byTime = new Map<number, Bar>()
    let cursor = id.end - 1
    for (;;) {
      const page = await feed.getBars({
        symbol: id.symbol,
        interval: id.interval,
        start: id.start,
        end: cursor,
        limit: PAGE,
        signal,
      })
      signal.throwIfAborted()
      let oldest = Infinity
      for (const bar of page) {
        if (bar.time < id.start || bar.time > cursor) continue
        byTime.set(bar.time, bar)
        oldest = Math.min(oldest, bar.time)
      }
      if (page.length < PAGE || oldest <= id.start || !Number.isFinite(oldest)) break
      cursor = oldest - 1
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time)
  }

  async function wholeTrades(feed: ServedFeed, id: HistoryChunkId, signal: AbortSignal): Promise<Trade[]> {
    const seen = new Set<string>()
    let rows: Trade[] = []
    let cursor = id.end - 1
    for (;;) {
      const page = await feed.getTrades!({ symbol: id.symbol, start: id.start, end: cursor, limit: PAGE, signal })
      signal.throwIfAborted()
      const fresh: Trade[] = []
      let oldest = Infinity
      for (const trade of page) {
        if (trade.time < id.start || trade.time > cursor) continue
        oldest = Math.min(oldest, trade.time)
        if (seen.has(trade.id)) continue
        seen.add(trade.id)
        fresh.push(trade)
      }
      // 新读到的都比已有的老（页是游标之前最近的一批），放在前面。
      rows = fresh.concat(rows)
      if (page.length < PAGE || oldest <= id.start || !Number.isFinite(oldest)) break
      // 游标含 oldest 这一毫秒（同一毫秒里没读完的笔下一页接着读，按 id 去重）；一整页都是已经读过的，说明一毫秒里的笔多过一页，取不全，宁可不存。
      if (fresh.length === 0)
        throw new Error(`历史逐笔取不全：${new Date(oldest).toISOString()} 这一毫秒的成交多过一页`)
      cursor = oldest
    }
    return rows
  }

  function wrap(feed: ServedFeed, source: string, wrapOptions: HistoryWrapOptions = {}): ServedFeed {
    const { accept } = wrapOptions
    async function getBars(request: BarsRequest): Promise<Bar[]> {
      const { symbol, interval, start, end, limit, signal } = request
      // 块缓存只存不复权的柱：复权的请求不进缓存，原样问数据源（复权由外面的 withAdjustment 从不复权的算，那一层的底柱照样走缓存）。
      if (request.adjust && request.adjust !== 'none') return feed.getBars(request)
      const shape = end === undefined || !(limit > 0) ? null : barsSpan(interval)
      if (end === undefined || !shape) return feed.getBars(request)
      return read<Bar>({
        id: { source, symbol, dataset: 'bars', interval },
        span: shape.span,
        tail: shape.ms,
        start,
        end,
        limit,
        signal,
        direct: (lo, hi, want) => feed.getBars({ symbol, interval, start: lo, end: hi, limit: want, signal }),
        ...(accept ? { accept } : {}),
        ...(store?.refresh && !accept
          ? {
              refresh: async (id: HistoryChunkId, inner: AbortSignal) => {
                try {
                  return (
                    (await store.refresh!(id, (from, to) => wholeBars(feed, { ...id, start: from, end: to }, inner))) ??
                    null
                  )
                } catch (error) {
                  inner.throwIfAborted()
                  log?.('历史缓存接不上最新一块，改从数据源取', error)
                  return null
                }
              },
            }
          : {}),
        whole: (id, inner) => wholeBars(feed, id, inner),
        passthrough: () => feed.getBars(request),
      })
    }

    const cached: ServedFeed = { ...feed, getBars }
    if (!feed.getTrades) return cached
    return {
      ...cached,
      async getTrades(request: TradesRequest): Promise<Trade[]> {
        const { symbol, start, end, limit, signal } = request
        if (end === undefined || !(limit > 0)) return feed.getTrades!(request)
        return read<Trade>({
          id: { source, symbol, dataset: 'trades', interval: '-' },
          span: TRADES_SPAN,
          tail: 0,
          start,
          end,
          limit,
          signal,
          direct: (lo, hi, want) => feed.getTrades!({ symbol, start: lo, end: hi, limit: want, signal }),
          whole: (id, inner) => wholeTrades(feed, id, inner),
          passthrough: () => feed.getTrades!(request),
        })
      },
    }
  }

  return {
    wrap,
    clearMemory() {
      hot.clear()
      hotRows = 0
    },
  }
}

/** 给数据源包上块缓存。 */
export const withHistoryCache = (
  feed: ServedFeed,
  cache: HistoryCache,
  source: string,
  options?: HistoryWrapOptions,
): ServedFeed => cache.wrap(feed, source, options)
