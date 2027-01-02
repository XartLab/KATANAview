// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountFeed } from '@katanaview/market/wire/account'
import type { Bar, BarsRequest, DepthUpdate, Trade, TradesRequest } from '@katanaview/market/wire/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import {
  CAPABILITY_IDS,
  type Capability,
  type CapabilityId,
  type ReplayHistory,
  type SourceInfo,
} from '@katanaview/market/wire/protocol'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST } from '@katanaview/market/wire/crypto'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { type Directory, type ServedStatusListener, type ServedSource } from '@katanaview/market/wire/source'
import { type Message } from '@katanaview/market/wire/message'
import { withHistoryCache, type HistoryCache } from '@katanaview/market/history-cache'
import { withHistoryReplay } from '@katanaview/market/history-replay'
import { withResample } from '@katanaview/market/resample-feed'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import type { SourceAdapter } from '../../sources.ts'
import { subscribeOkxDepth } from './depth.ts'
import type { BookArchive } from '../../warehouse/book-archive.ts'
import type { TradeArchive } from '../../warehouse/trade-archive.ts'
import { createOkxBookPort } from './book-port.ts'
import { createOkxTradePort } from './trade-port.ts'
import { createDerivativesStore, type DerivativesStore } from '../derivatives-store.ts'
import { createOkxDerivatives } from './derivatives.ts'
import { createOkxLiquidations } from './liquidations.ts'
import {
  candleChannel,
  NATIVE_BARS,
  NATIVE_FRAMES,
  OKX_SOURCE_ID,
  OKX_VENUE,
  toBar,
  toInstrument,
  toQuote,
  toTrade,
  type OkxMeta,
} from './mapping.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxLinkState, OkxOpenInterest, OkxPush, OkxTicker, OkxTrade } from './types.ts'
import type { UtaMarket } from './uta-market.ts'

// OKX 数据源适配器（#404）：公开行情，现货 + 永续，不需要密钥。品种目录与 24 小时行情、K 线（历史 + 实时）、逐笔、盘口。
// 账户（#405，只读）是同一个数据源的另外两个能力 account / trading：由 okx/account/ 的管理器经 AccountPort 接进来，
// 这个文件不认密钥（端口里只有能力声明、变化通知和账户通道），账户没配置、被拒、断线都只影响这两个能力，行情照常。
// 能力声明如实：做不到的写原因；底层 WebSocket 断了，依赖实时推送的能力显示 disconnected，重连上就恢复。
// 依赖 OkxRest / OkxStream 两个接口（okx-api 只在它们的实现里），所以测试里换成假 OKX 或内存实现都行。

/** 账户这一路（okx/account/ 的管理器）。适配器只转发它的能力声明和账户通道，起停由装配代码（live.ts）和 close 管。 */
export type AccountPort = {
  capabilities(): { account: Capability; trading: Capability }
  /** 能力变了通知（适配器据此重发数据源清单）；返回取消订阅函数。 */
  watch(listener: () => void): () => void
  feed: AccountFeed
  close(): void
}

export type OkxAdapterOptions = {
  rest: OkxRest
  stream: OkxStream
  /** 本机 UTA 只补报价和首份整本前的五档，不进入逐笔订阅。 */
  uta?: UtaMarket
  /** 账户（只读）；不给就是这个数据源没有账户能力，两个能力都写「没有」。 */
  account?: AccountPort
  /** 历史行情的块缓存（#394 PR 5）：给了，回放取过的历史存下来，同一段第二次不再发请求。 */
  historyCache?: HistoryCache
  /** 行情连接断了又重连上（不是第一次连上）：断开期间的历史要回补（仓库的回补，决策记录 0045）。 */
  onReconnect?: () => void
  /** 逐笔存档（#1786）：给了，选中的永续一直录着，足迹、按价位的成交、逐笔历史先从存档拿；不给就每次现取。 */
  trades?: TradeArchive
  /** 盘口存档（#4040）：给了，选中的永续持续录盘口，热力图与盘口历史直接从本地仓库读。 */
  books?: BookArchive
  /** 永续的资金费率、持仓量历史与收到的强平的本机存档（#1995）；不给就只在内存里。 */
  derivatives?: DerivativesStore
  /** 品种目录（instruments）缓存多久，毫秒；默认一小时（新上市的品种一小时内出现）。 */
  directoryTtlMs?: number
  /** 盘口重订的退避（测试里给 0）。 */
  depthBackoff?: (failures: number) => number
  /** 出错信息往哪写（不会带任何密钥，这里没有密钥）。 */
  log?: (message: string, error?: unknown) => void
}

export type OkxAdapter = SourceAdapter & { close(): void }

const DEFAULT_TTL = 60 * 60_000
const FIRST_TIME = Date.UTC(2019, 0, 1)
/** getBars、没说从哪一刻起的 getTrades 单次调用最多翻多少条（limit 不限时的保护；OKX 每页 100 条，限频下翻很多页要很久）。 */
export const MAX_ROWS_PER_CALL = 5000
/** OKX 直连每个品种占一路 WebSocket 订阅（上限待核对）。本机 UTA 共享一份快照，不受此限制。 */
export const MAX_LIVE_QUOTES = 200
/** 预设里 OKX 不原生、由 withResample 从日 / 月线合出来的周期。 */
const SYNTHESIZED_PRESETS = ['D2', 'D3', 'MN3', 'MN6', 'Y']
/** 历史逐笔能往回取多久（3 个月按 90 天算，留一天余量）。 */
const HISTORY_TRADES_WINDOW_MS = 89 * 86_400_000
/**
 * 回放里的历史（#394）：现货、永续一样，逐笔只有最近 3 个月，更早的回放交易按 1 分钟线估算。
 * 连接器截逐笔（tradesFrom）和回放场所定撮合口径（能力声明的 replayHistory）用的是这同一张表。
 */
const REPLAY_HISTORY: ReplayHistory[] = (['spot', 'perp'] as const).map((product) => ({
  product,
  finest: 'M1',
  tradesWindowMs: HISTORY_TRADES_WINDOW_MS,
  text: /*i18n*/ { id: 'service.okx.replayHistory', message: 'OKX 的历史逐笔只能取最近 3 个月，这一段回放没有逐笔' },
}))
const CANDLES_PAGE = 300
const HISTORY_CANDLES_PAGE = 100
const TRADES_PAGE = 500
const HISTORY_TRADES_PAGE = 100
const BACKFILL_BARS = 300
// 没在存档的品种断线重连后现取这么多笔：六页，约一秒，这一秒里实时成交先攒着。在存档的不在这里取（见 subscribeTrades）。
const BACKFILL_TRADES = 1000

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const DISCONNECTED: Message = /*i18n*/ { id: 'service.okx.marketDown', message: 'OKX 行情连接断开，正在重连' }

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- DOMException 的名字，不是界面文案
const abortError = () => new DOMException('已取消', 'AbortError')

export function createOkxAdapter(options: OkxAdapterOptions): OkxAdapter {
  const { rest, stream, uta } = options
  const log = options.log ?? ((message, error) => console.error(`[okx] ${message}`, error ?? ''))
  const ttl = options.directoryTtlMs ?? DEFAULT_TTL
  // 没给存档就只在内存里（测试、不落盘的入口）。
  const store = options.derivatives ?? createDerivativesStore(undefined, log)

  // ---- 连接状态 ----
  let linkState: OkxLinkState | 'idle' = 'idle'
  const linkListeners = new Set<(state: OkxLinkState) => void>()
  const infoListeners = new Set<() => void>()
  const stopAccount = options.account?.watch(() => {
    for (const listener of infoListeners) listener()
  })
  const stopKept = options.trades?.watch(() => {
    for (const listener of infoListeners) listener()
  })
  const stopLink = stream.onLink((state) => {
    const changed = linkState !== state
    const reconnected = linkState === 'down' && state === 'up'
    linkState = state
    if (reconnected) options.onReconnect?.()
    for (const listener of linkListeners) listener(state)
    if (changed) for (const listener of infoListeners) listener()
  })
  const link = {
    state: () => linkState,
    subscribe(listener: (state: OkxLinkState) => void) {
      linkListeners.add(listener)
      return () => {
        linkListeners.delete(listener)
      }
    },
  }

  // ---- 能力声明 ----
  const unsupported = (text: Message): Capability => ({ ok: false, reason: { code: 'source_unsupported', text } })
  const live = (): Capability =>
    linkState === 'down' ? { ok: false, reason: { code: 'disconnected', text: DISCONNECTED } } : { ok: true }

  function info(): SourceInfo {
    const capabilities: Partial<Record<CapabilityId, Capability>> = {
      directory: { ok: true },
      bars: {
        ...live(),
        // 原生的 + 从原生的合出来的预设（别的自定义周期同样能合，这里只列预设）。
        intervals: { list: [...NATIVE_FRAMES, ...SYNTHESIZED_PRESETS], synthesized: [...SYNTHESIZED_PRESETS] },
      },
      quotes: live(),
      // 存着的逐笔断线也能用；实时那一路断没断由订阅自己报（onStatus）。
      trades: options.trades ? { ok: true, archive: true } : live(),
      depth: live(),
      tradeQuotes: unsupported(
        /*i18n*/ { id: 'service.okx.noTradeQuotes', message: 'OKX 的公开逐笔不带成交前后的买一卖一' },
      ),
      liquidations: live(),
      query: { ok: true },
      depthHistory: options.books
        ? { ok: true }
        : unsupported(/*i18n*/ { id: 'service.okx.noDepthHistory', message: 'OKX 没有公开的历史订单簿' }),
      // 存着逐笔就从逐笔汇总（断线也能用）；没有存档的入口做不了。
      volumeAtPrice: options.trades
        ? { ok: true }
        : unsupported(
            /*i18n*/ { id: 'service.okx.noVolumeAtPrice', message: 'OKX 没有按价格汇总的成交接口，不拿 K 线凑' },
          ),
      replay: { ok: true },
      account: options.account
        ? options.account.capabilities().account
        : unsupported(/*i18n*/ { id: 'service.okx.noAccountEntry', message: '这个入口没有接账户' }),
      trading: options.account
        ? options.account.capabilities().trading
        : unsupported(/*i18n*/ { id: 'service.okx.noAccountEntry', message: '这个入口没有接账户' }),
    }
    // 与模拟源一致：每项都写，缺的写原因。
    const complete: SourceInfo['capabilities'] = {}
    for (const id of CAPABILITY_IDS)
      complete[id] =
        capabilities[id] ?? unsupported(/*i18n*/ { id: 'service.okx.notInThisVersion', message: '这一版没有' })
    return {
      id: OKX_SOURCE_ID,
      venues: [OKX_VENUE],
      name: 'OKX',
      scope: /*i18n*/ { id: 'service.okx.scope', message: '现货 + 永续' },
      note: /*i18n*/ {
        id: 'service.okx.note',
        message:
          '公开行情不需要密钥；账户只读，要在连接设置里填模拟盘密钥。K 线 6 小时以上用 UTC 日历。永续的持仓量按美元计；资金费率与持仓量有历史（持仓量只有最近 1440 条，更早的靠本机存档），强平只有实时的（从连上起记，不回补）',
      },
      // 最早有数据的时刻：BTC-USDT 现货的最早日期没核对，保守取晚一点（逐品种的最早时刻本票不做）。
      firstTime: FIRST_TIME,
      state: 'ready',
      capabilities: complete,
      // 现取逐笔赶不上回放：回放交易只在本机存着逐笔的那一段按逐笔撮合，别处按 K 线估算。没有存档就一段也没有。
      replayHistory: REPLAY_HISTORY.map((item) => ({ ...item, stored: options.trades?.kept() ?? [] })),
      datasets: [
        describeDataset(CRYPTO_FUNDING, {
          refresh: { kind: 'interval', seconds: 10 },
          origin: {
            provider: OKX_SOURCE_ID,
            official: true,
            note: 'OKX REST public/funding-rate-history (latest 3 months) and public/funding-rate (next settlement); older rows are kept from earlier reads on this machine',
          },
        }),
        describeDataset(CRYPTO_OPEN_INTEREST, {
          refresh: { kind: 'interval', seconds: 60 },
          origin: {
            provider: OKX_SOURCE_ID,
            official: true,
            note: 'OKX REST rubik/stat/contracts/open-interest-history (latest 1440 rows only); older rows are kept from earlier reads on this machine',
          },
        }),
      ],
    }
  }

  // ---- 品种目录 ----
  type Catalog = {
    loadedAt: number
    instruments: Instrument[]
    byRef: Map<string, OkxMeta>
    byInstId: Map<string, OkxMeta>
  }
  let catalog: Promise<Catalog> | null = null
  let catalogAt = 0
  const interestByRef = new Map<string, number>()

  function loadCatalog(now: number): Promise<Catalog> {
    if (catalog && now - catalogAt < ttl) return catalog
    catalogAt = now
    const loading = (async (): Promise<Catalog> => {
      const [spot, swap] = await Promise.all([rest.instruments('SPOT'), rest.instruments('SWAP')])
      const instruments: Instrument[] = []
      const byRef = new Map<string, OkxMeta>()
      const byInstId = new Map<string, OkxMeta>()
      for (const raw of [...spot, ...swap]) {
        const mapped = toInstrument(raw)
        if (!mapped || byRef.has(mapped.meta.ref)) continue
        instruments.push(mapped.instrument)
        byRef.set(mapped.meta.ref, mapped.meta)
        byInstId.set(mapped.meta.instId, mapped.meta)
      }
      return { loadedAt: now, instruments, byRef, byInstId }
    })()
    catalog = loading
    // 失败了不留着坏结果：下次再试。
    loading.catch(() => {
      if (catalog === loading) catalog = null
    })
    return loading
  }

  async function metaFor(ref: string, now: number): Promise<OkxMeta> {
    const meta = (await loadCatalog(now)).byRef.get(ref)
    if (!meta) throw new Error(`OKX 没有这个品种：${ref}`)
    return meta
  }

  function quotesFrom(
    metas: ReadonlyMap<string, OkxMeta>,
    tickers: readonly OkxTicker[],
    interests: readonly OkxOpenInterest[],
  ): Map<string, Quote24h> {
    const byInstId = new Map([...metas.values()].map((meta) => [meta.instId, meta]))
    const interestById = new Map(interests.map((item) => [item.instId, item]))
    const quotes = new Map<string, Quote24h>()
    for (const ticker of tickers) {
      const meta = byInstId.get(ticker.instId)
      if (!meta) continue
      const quote = toQuote(ticker, meta, interestById.get(ticker.instId))
      if (!quote) continue
      if (quote.openInterest !== undefined) interestByRef.set(meta.ref, quote.openInterest)
      quotes.set(meta.ref, quote)
    }
    return quotes
  }

  /** 实时推来的行情不带持仓量，沿用目录里最近一次拿到的。 */
  function withInterest(ref: string, quote: Quote24h): Quote24h {
    const interest = interestByRef.get(ref)
    return interest === undefined ? quote : { ...quote, openInterest: interest }
  }

  options.trades?.attach(createOkxTradePort({ rest, stream, metaFor: (ref) => metaFor(ref, Date.now()) }))
  options.books?.attach(createOkxBookPort({ stream, metaFor: (ref) => metaFor(ref, Date.now()) }))

  // ---- K 线 ----
  async function fetchBars(
    meta: OkxMeta,
    interval: string,
    query: { start?: number; end?: number; limit: number },
    signal?: AbortSignal,
  ): Promise<Bar[]> {
    const bar = NATIVE_BARS[interval]
    if (!bar) throw new Error(`OKX 不原生提供 ${interval} 周期`)
    const want = Math.min(query.limit, MAX_ROWS_PER_CALL)
    if (want <= 0) return []
    const found: Bar[] = []
    // OKX 的 after = 比这个时间更早的；要 ≤ end 的，所以传 end + 1。
    let after = query.end === undefined ? undefined : query.end + 1
    // 近期的走 candles（每页 300），翻到它没有了再换 history-candles（每页 100，更老）。
    let history = false
    let reachedStart = false
    while (found.length < want && !reachedStart) {
      if (signal?.aborted) throw abortError()
      const page = await rest.candles({
        instId: meta.instId,
        bar,
        ...(after === undefined ? {} : { after }),
        limit: Math.min(history ? HISTORY_CANDLES_PAGE : CANDLES_PAGE, want - found.length),
        history,
      })
      if (page.length === 0) {
        if (history) break
        history = true
        continue
      }
      let oldest = Number.POSITIVE_INFINITY
      for (const row of page) {
        const parsed = toBar(row, meta)
        if (!parsed) continue
        oldest = Math.min(oldest, parsed.time)
        if (query.start !== undefined && parsed.time < query.start) {
          reachedStart = true
          continue
        }
        if (query.end !== undefined && parsed.time > query.end) continue
        found.push(parsed)
      }
      // 翻页必须往更早走，否则就是服务端不按约定给，停下来而不是空转。
      if (!Number.isFinite(oldest) || (after !== undefined && oldest >= after)) break
      after = oldest
    }
    return found
      .sort((a, b) => a.time - b.time)
      .filter((bar, index, all) => index === 0 || all[index - 1].time !== bar.time)
      .slice(-want)
  }

  // ---- 逐笔 ----
  async function fetchTrades(
    meta: OkxMeta,
    query: Omit<TradesRequest, 'signal' | 'symbol'>,
    signal?: AbortSignal,
  ): Promise<Trade[]> {
    // 说了从哪一刻起就一直翻到那一刻（或 limit），不在 MAX_ROWS_PER_CALL 停：停了会少一截又不说，足迹图曾经因此缺成交（#1786）。
    const want = query.start === undefined ? Math.min(query.limit, MAX_ROWS_PER_CALL) : query.limit
    if (want <= 0) return []
    const found: Trade[] = []
    let page: OkxTrade[]
    // 第一页：没指定结束时间就取最近的；指定了就按时间定位（更早的，不含 end + 1）。
    page =
      query.end === undefined
        ? await rest.trades({ instId: meta.instId, limit: Math.min(TRADES_PAGE, want) })
        : await rest.historyTrades({
            instId: meta.instId,
            by: 'ts',
            after: String(query.end + 1),
            limit: Math.min(HISTORY_TRADES_PAGE, want),
          })
    let reachedStart = false
    while (page.length > 0) {
      if (signal?.aborted) throw abortError()
      let oldestId = ''
      for (const row of page) {
        const parsed = toTrade(row, meta)
        if (!parsed) continue
        oldestId = parsed.id
        if (query.start !== undefined && parsed.time < query.start) {
          reachedStart = true
          continue
        }
        if (query.end !== undefined && parsed.time > query.end) continue
        found.push(parsed)
      }
      if (reachedStart || found.length >= want || !oldestId) break
      // 之后按成交编号往更早翻（同一毫秒里有很多笔时按时间翻会漏）。
      page = await rest.historyTrades({
        instId: meta.instId,
        by: 'id',
        after: oldestId,
        limit: Math.min(HISTORY_TRADES_PAGE, want - found.length),
      })
    }
    // 最新的在前 → 升序；同一笔只留一次；时间相同保持 OKX 给的相对顺序（反过来）。
    const seen = new Set<string>()
    const ascending: Trade[] = []
    for (const trade of found.reverse()) {
      if (seen.has(trade.id)) continue
      seen.add(trade.id)
      ascending.push(trade)
    }
    return ascending.sort((a, b) => a.time - b.time).slice(-want)
  }

  /** 有起点的逐笔：存档里连续有的那一段从存档拿，更早的现取。末尾那一刻存档没有（没在录、正断着）就整段现取。 */
  async function tradesBetween(
    meta: OkxMeta,
    query: Omit<TradesRequest, 'signal' | 'symbol'>,
    now: number,
    signal?: AbortSignal,
  ): Promise<Trade[]> {
    const { start, limit } = query
    if (!options.trades || start === undefined) return fetchTrades(meta, query, signal)
    const end = query.end ?? now
    const coverage = await options.trades.coverage(meta.ref, start, end)
    if (!coverage || coverage.from > end) return fetchTrades(meta, query, signal)
    const later = await options.trades.trades(meta.ref, coverage.from, end)
    // 读的时候发现有坏帧、已经丢掉了：按丢掉以后的覆盖重来。
    const after = await options.trades.coverage(meta.ref, start, end)
    if (!after || after.from > coverage.from) return tradesBetween(meta, query, now, signal)
    if (coverage.from <= start || later.length >= limit) return later.slice(-limit)
    const earlier = await fetchTrades(meta, { start, end: coverage.from - 1, limit: limit - later.length }, signal)
    return [...earlier, ...later]
  }

  /** 只有存着逐笔才有的几个读法；until 是能看到哪一刻（实时是现在，回放是回放的那一刻）。 */
  function recorded(
    until: () => number,
  ): Pick<ServedFeed, 'getTradeCoverage' | 'getTradeBars' | 'getVolumeAtPrice' | 'getDepthHistory'> {
    const { trades, books } = options
    return {
      ...(trades
        ? {
            getTradeCoverage: ({ symbol, start, end }) => trades.coverage(symbol, start, Math.min(end, until())),
            getTradeBars: ({ symbol, ms, tickSize, start, end }) =>
              trades.timeBars({ instrument: symbol, ms, tickSize, start, end: Math.min(end ?? Infinity, until()) }),
            async getVolumeAtPrice({ symbol, start, end, group }) {
              const rows = await trades.volumeAtPrice(symbol, start, Math.min(end, until()), group ?? 0)
              if (!rows) throw new Error(`${symbol} 没有在存逐笔成交，到「设置 › 回放 › 逐笔成交存档」里加上它`)
              return rows
            },
          }
        : {}),
      ...(books
        ? {
            getDepthHistory: ({ symbol, start, end, step, group, depth }) =>
              books.depthHistory({ instrument: symbol, start, end: Math.min(end, until()), step, group, depth }),
          }
        : {}),
    }
  }

  /** 实时订阅的公共部分：连接状态上报，断开后重连上的补救。 */
  function trackLink(onStatus: ServedStatusListener | undefined, recover: () => void): () => void {
    let wasDown = linkState === 'down'
    if (linkState === 'up') onStatus?.(true)
    else if (linkState === 'down') onStatus?.(false, DISCONNECTED)
    return link.subscribe((state) => {
      if (state === 'down') {
        wasDown = true
        onStatus?.(false, DISCONNECTED)
        return
      }
      onStatus?.(true)
      if (wasDown) recover()
      wasDown = false
    })
  }

  function pushFailure(
    push: OkxPush,
    onStatus: ServedStatusListener | undefined,
  ): push is Extract<OkxPush, { kind: 'error' }> {
    if (push.kind !== 'error') return false
    onStatus?.(
      false,
      /*i18n*/ {
        id: 'service.okx.subscribeRejected',
        message: 'OKX 拒绝了订阅：{detail}',
        values: { detail: push.message },
      },
    )
    return true
  }

  function feed(now: () => number): ServedFeed {
    const liquidations = createOkxLiquidations({
      stream,
      metaFor: (ref) => metaFor(ref, now()),
      now,
      store,
      log,
      pushFailure,
      trackLink,
    })
    return {
      getLiquidations: liquidations.getLiquidations,
      subscribeLiquidations: liquidations.subscribeLiquidations,
      async getBars({ symbol, interval, start, end, limit, signal }: BarsRequest) {
        return fetchBars(await metaFor(symbol, now()), interval, { start, end, limit }, signal)
      },
      subscribeBars({ symbol, interval }, onBar, onStatus) {
        let stopped = false
        const stops: (() => void)[] = []
        void (async () => {
          try {
            const meta = await metaFor(symbol, now())
            const bar = NATIVE_BARS[interval]
            if (!bar) throw new Error(`OKX 不原生提供 ${interval} 周期`)
            if (stopped) return
            let latest = 0
            const emit = (bars: readonly Bar[], backfill = false) => {
              for (const item of bars) {
                latest = Math.max(latest, item.time)
                onBar(item, backfill)
              }
            }
            stops.push(
              stream.subscribe({ channel: candleChannel(bar), instId: meta.instId }, (push) => {
                if (pushFailure(push, onStatus) || push.kind !== 'data') return
                emit(push.data.flatMap((row) => (Array.isArray(row) ? (toBar(row as string[], meta) ?? []) : [])))
              }),
              // 断线重连之后补上断线期间的 K 线（至少从最后一根起）。
              trackLink(onStatus, () => {
                if (latest === 0) return
                fetchBars(meta, interval, { start: latest, limit: BACKFILL_BARS })
                  .then((bars) => {
                    if (!stopped) emit(bars, true)
                  })
                  .catch((error: unknown) => log('补 K 线失败', error))
              }),
            )
          } catch (error) {
            if (!stopped) onStatus?.(false, errorText(error))
          }
        })()
        return () => {
          stopped = true
          for (const stop of stops) stop()
        }
      },
      async getTrades({ symbol, start, end, limit, signal }: TradesRequest) {
        return tradesBetween(await metaFor(symbol, now()), { start, end, limit }, now(), signal)
      },
      ...recorded(now),
      subscribeTrades({ symbol }, onTrades, onStatus) {
        let stopped = false
        const stops: (() => void)[] = []
        void (async () => {
          try {
            const meta = await metaFor(symbol, now())
            if (stopped) return
            // 去重：断线补上来的和实时推来的可能重叠。成交号一直往上走，只留比已发出的更新的；不能只比同一个号：
            // 实时的一条可能并了几笔（tradeId 是最后一笔的号，count 是几笔），历史接口是一笔一条。
            let edge = 0
            let edgeId = 0
            /** 一条成交；first 是它盖住的第一个号。 */
            type Piece = { trade: Trade; first: number }
            /** 已发的最后一毫秒里的几条。 */
            let tail: Piece[] = []
            /** 补的时候攒着的实时成交。 */
            let held: Piece[] | null = null
            /** 补的时候又断过、又连上了：手里这一次可能没取到后来断的那段，再取一次。 */
            let again = false
            /** 没发过的那部分：补来的只到一条合并成交盖住的前几笔、那一条后到的，减掉已经发了的几笔。 */
            const unsent = ({ trade, first }: Piece): Piece[] => {
              if (Number(trade.id) <= edgeId) return []
              if (first > edgeId) return [{ trade, first }]
              const sent = tail.reduce((sum, item) => sum + (item.first >= first ? item.trade.amount : 0), 0)
              return [{ trade: { ...trade, amount: Number((trade.amount - sent).toPrecision(12)) }, first: edgeId + 1 }]
            }
            const emit = (pieces: readonly Piece[]) => {
              const fresh = pieces.flatMap(unsent)
              if (fresh.length === 0) return
              fresh.sort((a, b) => Number(a.trade.id) - Number(b.trade.id))
              const last = fresh.at(-1)!.trade
              edge = Math.max(edge, last.time)
              edgeId = Number(last.id)
              tail = [...tail, ...fresh].filter(({ trade }) => trade.time === last.time)
              onTrades(fresh.map(({ trade }) => trade))
            }
            stops.push(
              stream.subscribe({ channel: 'trades', instId: meta.instId }, (push) => {
                if (pushFailure(push, onStatus) || push.kind !== 'data') return
                const batch = push.data.flatMap((row) => {
                  const trade = toTrade(row as OkxTrade, meta)
                  return trade ? { trade, first: Number(trade.id) - Number((row as OkxTrade).count || 1) + 1 } : []
                })
                if (held) held.push(...batch)
                else emit(batch)
              }),
              // 断线那一段：在存档的品种由存档补一次、各个订阅共用，这里照发实时；界面按覆盖情况等它补上再重画（trade-series.ts）。
              // 没在存的现取一小段，期间到的实时成交先攒着：先发出去的话，补回来的都比它早，会被当成旧的丢掉。
              trackLink(onStatus, () => {
                if (edge === 0) return
                if (held) {
                  again = true
                  return
                }
                held = []
                void (async () => {
                  // 一次最多取回最近一截：又断过要再取时，前一次取到的也留着，后一次可能已经够不着那么早的。
                  const filled = new Map<string, Trade>()
                  do {
                    again = false
                    try {
                      if (!(await options.trades?.coverage(symbol, edge, now())))
                        for (const trade of await fetchTrades(meta, { start: edge, limit: BACKFILL_TRADES }))
                          filled.set(trade.id, trade)
                    } catch (error) {
                      log('补逐笔失败', error)
                    }
                  } while (again && !stopped)
                  const waiting = held ?? []
                  held = null
                  if (stopped) return
                  // 两边都有的用攒着的那一条：历史可能只取到它盖住的前几笔。
                  const missed = [...filled.values()].filter(
                    ({ id }) =>
                      !waiting.some(({ trade, first }) => Number(id) >= first && Number(id) <= Number(trade.id)),
                  )
                  emit([...missed.map((trade) => ({ trade, first: Number(trade.id) })), ...waiting])
                })()
              }),
            )
          } catch (error) {
            if (!stopped) onStatus?.(false, errorText(error))
          }
        })()
        return () => {
          stopped = true
          for (const stop of stops) stop()
        }
      },
      subscribeDepth({ symbol }, onDepth: (update: DepthUpdate) => void, onStatus) {
        let stopped = false
        let stop: (() => void) | null = null
        void metaFor(symbol, now()).then(
          (meta) => {
            if (stopped) return
            stop = subscribeOkxDepth({ stream, meta, link, uta, backoff: options.depthBackoff }, onDepth, onStatus)
          },
          (error: unknown) => {
            if (!stopped) onStatus?.(false, errorText(error))
          },
        )
        return () => {
          stopped = true
          stop?.()
        }
      },
    }
  }

  async function directory(now: number): Promise<Directory> {
    const loaded = await loadCatalog(now)
    // 持仓量拿不到不影响目录（只是少一列），所以单独兜底；其余失败照常往外抛。
    const [spot, swap, interests] = await Promise.all([
      rest.tickers('SPOT'),
      rest.tickers('SWAP'),
      rest.openInterest().catch((error: unknown) => {
        log('取持仓量失败，目录里先不带', error)
        return [] as OkxOpenInterest[]
      }),
    ])
    return { instruments: loaded.instruments, quotes: quotesFrom(loaded.byRef, [...spot, ...swap], interests) }
  }

  function subscribeQuotes(
    refs: readonly string[],
    onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void,
    now: () => number,
    onStatus?: ServedStatusListener,
  ): () => void {
    let stopped = false
    const stops: (() => void)[] = []
    void (async () => {
      try {
        const loaded = await loadCatalog(now())
        const metas = new Map<string, OkxMeta>()
        for (const ref of refs) {
          const meta = loaded.byRef.get(ref)
          if (meta) metas.set(ref, meta)
        }
        if (metas.size === 0 || stopped) return
        // UTA 订阅跟着自选走，不能等交易所全市场快照，也不能截断到直连的频道数。
        const latest = new Map<string, number>()
        const fromUta = new Set<string>()
        const emit = (meta: OkxMeta, rows: readonly OkxTicker[], local: boolean) => {
          if (stopped) return
          const next = new Map<string, Quote24h>()
          for (const row of rows) {
            const time = Number(row.ts)
            const previous = latest.get(meta.instId) ?? 0
            if ((local || fromUta.has(meta.instId)) && !(time > previous)) continue
            const quote = toQuote(row, meta)
            if (!quote) continue
            if (local) fromUta.add(meta.instId)
            if (time > previous) latest.set(meta.instId, time)
            next.set(meta.ref, withInterest(meta.ref, quote))
          }
          if (next.size > 0) onQuotes(next)
        }
        if (uta) {
          for (const meta of metas.values()) {
            stops.push(
              uta.subscribe(meta.instId, ({ ticker }) => {
                if (ticker) emit(meta, [ticker], true)
              }),
            )
          }
        }
        // 订阅时先推一次：按用到的产品类型各取一次全量行情（一次请求覆盖所有品种）。
        const products = new Set([...metas.values()].map((meta) => meta.product))
        const [spot, swap, interests] = await Promise.all([
          products.has('spot')
            ? rest.tickers('SPOT').catch((e: unknown) => {
                log('现货行情快照失败', e)
                return []
              })
            : [],
          products.has('perp')
            ? rest.tickers('SWAP').catch((e: unknown) => {
                log('永续行情快照失败', e)
                return []
              })
            : [],
          products.has('perp') ? rest.openInterest().catch(() => [] as OkxOpenInterest[]) : [],
        ])
        if (stopped) return
        const tickers = [...spot, ...swap].filter((row) => {
          if (!uta) return true
          const time = Number(row.ts)
          if (fromUta.has(row.instId) && !(time > latest.get(row.instId)!)) return false
          if (Number.isFinite(time)) latest.set(row.instId, time)
          return true
        })
        const first = quotesFrom(metas, tickers, interests)
        if (first.size > 0) onQuotes(first)
        if (stopped) return
        for (const meta of [...metas.values()].slice(0, MAX_LIVE_QUOTES)) {
          stops.push(
            stream.subscribe({ channel: 'tickers', instId: meta.instId }, (push) => {
              if (metas.size === 1 && pushFailure(push, onStatus)) return
              if (push.kind === 'data') emit(meta, push.data as OkxTicker[], false)
            }),
          )
        }
        // 行情连接断了要报：不报的话订阅者手里最后那个价会一直当现价。连上后交易所对每个频道先推一份现在的。
        // 放在快照后面，断着的时候订阅的，那份快照也不能当现价。
        stops.push(trackLink(onStatus, () => {}))
      } catch (error) {
        if (stopped) return
        log('行情订阅失败', error)
        onStatus?.(false, errorText(error))
      }
    })()
    return () => {
      stopped = true
      for (const stop of stops) stop()
    }
  }

  const cachedHistory = (history: ServedFeed) =>
    options.historyCache ? withHistoryCache(history, options.historyCache, OKX_SOURCE_ID) : history

  return {
    info,
    watch(listener) {
      infoListeners.add(listener)
      return () => {
        infoListeners.delete(listener)
      }
    },
    open(clock): ServedSource {
      const now = () => clock.now()
      return {
        feed: withResample(feed(now), { native: () => NATIVE_FRAMES }),
        directory: () => directory(now()),
        subscribeQuotes: (refs, onQuotes, onStatus) => subscribeQuotes(refs, onQuotes, now, onStatus),
        liquidationPrice: 'last',
        query: createOkxDerivatives({ rest, store, metaFor: (ref) => metaFor(ref, now()), now }),
        ...(options.account ? { account: options.account.feed } : {}),
      }
    },
    // 回放（#394）：按回放时钟放 REST 取到的历史（withHistoryReplay）。K 线走 history-candles；逐笔走 history-trades，
    // OKX 文档写它只有最近 3 个月（2026-10 记忆，待核对官方文档），更早的回放里没有逐笔、明说原因。
    replay(clock): ServedSource {
      const now = () => Date.now()
      const history = cachedHistory(withResample(feed(now), { native: () => NATIVE_FRAMES }))
      return {
        history,
        feed: {
          ...withHistoryReplay(history, clock, {
            finest: () => REPLAY_HISTORY[0].finest,
            tradesFrom: () => ({ time: Date.now() - HISTORY_TRADES_WINDOW_MS, text: REPLAY_HISTORY[0].text }),
          }),
          ...recorded(() => clock.now()),
        },
        // 目录照实时的，24 小时行情是现在的、不是回放那一刻的，回放里不给。
        directory: async () => ({ instruments: (await loadCatalog(now())).instruments, quotes: new Map() }),
      }
    },
    close() {
      uta?.close()
      stopLink()
      stopKept?.()
      stopAccount?.()
      options.account?.close()
      stream.close()
    },
  }
}
