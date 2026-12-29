// SPDX-License-Identifier: AGPL-3.0-only
// 币安的公开行情连接器（#325，决策记录 0020「内置一个免 Key 的加密公开行情连接」）：一个数据源适配器（SourceAdapter），
// 现货与 U 本位永续两个产品合在一个数据源里（id binance，交易所 binance：前端按交易所找数据源，一个交易所只能有一个数据源）。
// 这个目录只有公开行情：只发 GET 公开接口和订阅公开流，不要 Key；账户、下单、签名全在 account/ 里（#3579），经 options.account 挂上来。
// 别的交易所照这个目录再写一个适配器（exchanges/okx/ 就是），在 child.ts 的数据源清单里加一行，通用的部分（限频器、重连、退避）在 exchanges/ 下。
//
// 给什么、不给什么（能力声明，缺的写原因）：
//   给：品种目录与 24 小时行情、历史与实时 K 线（周期不全的由 withResample 合成）、逐笔（归集成交）、实时盘口（快照 + 差量对齐）、
//       永续的资金费率与持仓量（走 Quote24h，进自选的资金费率、持仓量列）；数据集 crypto.tickers（全市场 24 小时行情，筛选器用，tickers.ts）。
//       成交前后的买一卖一（#369）：实时逐笔同时订 bookTicker 拼出 before / after，历史笔与重连补来的笔不带（top-of-book.ts）。
//       永续的强平（#369）：实时 forceOrder 流；币安没有公开的强平历史接口，从连上那一刻开始记、不回补（liquidations.ts）。
//       永续的资金费率历史与持仓量历史（#1995）：数据集 crypto.funding、crypto.openInterest（derivatives.ts），取过的并进本机存档。
//       现货没有强平（币安只有永续有这条流），现货品种订强平会得到「没有」的状态，不拿别的凑。
//   不给：盘口历史与按价位汇总的成交（币安没有这两类接口，要自己记录或拿逐笔凑，不凑）。
// 回放（#394）：按回放时钟放 REST 取到的真实历史（withHistoryReplay）：K 线全程；逐笔现货全程，永续只有最近 48 小时
// （币安 USDⓈ-M 的 aggTrades 文档写明只能查最近 48 小时，#394 调研 2026-10-18 读，待在真接口上核对），更早的回放里没有逐笔、明说原因。

import { withHistoryCache, type HistoryCache } from '@katanaview/market/history-cache'
import { withHistoryReplay } from '@katanaview/market/history-replay'
import { withResample } from '@katanaview/market/resample-feed'
import {
  CAPABILITY_IDS,
  WireError,
  type Capability,
  type ReplayHistory,
  type SourceInfo,
} from '@katanaview/market/wire/protocol'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST, CRYPTO_TICKERS } from '@katanaview/market/wire/crypto'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { type Message } from '@katanaview/market/wire/message'
import type { SourceAdapter } from '../../sources.ts'
import { createBars } from './bars.ts'
import { createCatalog } from './catalog.ts'
import { createDerivativesStore, type DerivativesStore } from '../derivatives-store.ts'
import { createDepth } from './depth.ts'
import { createDerivatives } from './derivatives.ts'
import { createLiquidations } from './liquidations.ts'
import { nativeIntervals } from './endpoints.ts'
import { BINANCE_TUNING, createMarket, type MarketOptions } from './market.ts'
import { createQuotes } from './quotes.ts'
import { createTickers, TICKERS_TTL_MS } from './tickers.ts'
import { createTrades } from './trades.ts'
import type { BinanceAccounts } from './account/index.ts'
import { FIRST_TIME, parseRef, VENUE } from './symbols.ts'

export const BINANCE_SOURCE_ID = 'binance'

export type { BinanceEndpoints } from './endpoints.ts'
export type { BinanceTuning } from './market.ts'

/** 永续逐笔能往回取多久：文档写 48 小时，留几分钟余量（请求在路上时窗口还在往前走）。 */
const PERP_TRADES_WINDOW_MS = 48 * 3_600_000 - 5 * 60_000

/**
 * 回放里的历史（#394）：永续没有秒级 K 线，逐笔只有最近 48 小时，更早的回放交易按 1 分钟线估算；现货逐笔全程都有。
 * 连接器截逐笔（tradesFrom）和回放场所定撮合口径（能力声明的 replayHistory）用的是这同一张表。
 */
const REPLAY_HISTORY: ReplayHistory[] = [
  {
    product: 'perp',
    finest: 'M1',
    tradesWindowMs: PERP_TRADES_WINDOW_MS,
    text: /*i18n*/ {
      id: 'service.binance.replayHistory',
      message: '币安永续的逐笔只能取最近 48 小时，这一段回放没有逐笔',
    },
  },
  { product: 'spot', finest: 'S1', tradesWindowMs: null, text: '' },
]
const historyOf = (symbol: string) => REPLAY_HISTORY.find((item) => item.product === parseRef(symbol)?.product)

const unsupported = (text: Message): Capability => ({ ok: false, reason: { code: 'source_unsupported', text } })

/** 账户这一路（account/ 的管理器）：适配器只转发它的能力声明和账户通道。 */
type AccountPort = Pick<BinanceAccounts['manager'], 'capabilities' | 'watch' | 'feed'>

const NO_ACCOUNT = unsupported(/*i18n*/ { id: 'service.binance.noAccountEntry', message: '这个入口没有接账户' })

export function binanceInfo(account?: AccountPort): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS)
    capabilities[id] = unsupported(/*i18n*/ { id: 'service.binance.noData', message: '币安连接器没有这项数据' })
  capabilities.directory = { ok: true }
  capabilities.bars = { ok: true, intervals: 'all' }
  capabilities.quotes = { ok: true }
  capabilities.trades = { ok: true }
  capabilities.depth = { ok: true }
  // 数据源级的声明分不出现货与永续，所以按「有就给」声明，各产品的差别写在 note 里，品种级的差别由订阅状态说明。
  capabilities.tradeQuotes = { ok: true }
  capabilities.liquidations = { ok: true }
  capabilities.depthHistory = unsupported(
    /*i18n*/ { id: 'service.binance.noDepthHistory', message: '币安不提供订单簿历史，要自己长期记录' },
  )
  capabilities.volumeAtPrice = unsupported(
    /*i18n*/ { id: 'service.binance.noVolumeAtPrice', message: '币安没有按价位汇总的成交接口，这一版不拿逐笔去凑' },
  )
  capabilities.replay = { ok: true }
  // 声明了 crypto.tickers 数据集就要声明 query 能力：前端按能力决定接不接 query（service-sources.ts、remote.ts）。
  capabilities.query = { ok: true }
  const { account: feed, trading } = account?.capabilities() ?? { account: NO_ACCOUNT, trading: NO_ACCOUNT }
  capabilities.account = feed
  capabilities.trading = trading
  return {
    id: BINANCE_SOURCE_ID,
    venues: [VENUE],
    name: /*i18n*/ { id: 'service.binance.name', message: '币安' },
    scope: /*i18n*/ { id: 'service.binance.scope', message: '现货与 U 本位永续' },
    note: /*i18n*/ {
      id: 'service.binance.note',
      message:
        '公开行情不要 Key；永续没有秒级 K 线，回放里永续的逐笔只有最近 48 小时；强平只有永续有且只有实时的（从连上起记，不回补，每个品种每秒最多一笔）；成交前后的买一卖一只有实时逐笔带',
    },
    firstTime: FIRST_TIME,
    state: 'ready',
    capabilities,
    replayHistory: REPLAY_HISTORY,
    datasets: [
      describeDataset(CRYPTO_TICKERS, {
        refresh: { kind: 'interval', seconds: TICKERS_TTL_MS / 1000 },
        origin: {
          provider: BINANCE_SOURCE_ID,
          official: true,
          note: 'Binance public REST: spot and USD-M ticker/24hr, USD-M premiumIndex',
        },
      }),
      describeDataset(CRYPTO_FUNDING, {
        refresh: { kind: 'interval', seconds: 10 },
        origin: {
          provider: BINANCE_SOURCE_ID,
          official: true,
          note: 'Binance USD-M REST fundingRate history and premiumIndex (next settlement); older rows are kept from earlier reads on this machine',
        },
      }),
      describeDataset(CRYPTO_OPEN_INTEREST, {
        refresh: { kind: 'interval', seconds: 60 },
        origin: {
          provider: BINANCE_SOURCE_ID,
          official: true,
          note: 'Binance USD-M REST futures/data/openInterestHist (latest 1 month only); older rows are kept from earlier reads on this machine',
        },
      }),
    ],
  }
}

export function binanceAdapter(
  options: MarketOptions & {
    historyCache?: HistoryCache
    derivatives?: DerivativesStore
    perpBannedUntil?: number
    account?: AccountPort
  } = {},
): SourceAdapter {
  const tuning = options.tuning ?? BINANCE_TUNING
  const markets = { spot: createMarket('spot', options), perp: createMarket('perp', options) }
  // 服务重启不应提前结束先前收到的 418 暂停。时间戳来自交易所响应，单位为毫秒。
  if (options.perpBannedUntil && options.perpBannedUntil > Date.now())
    markets.perp.rest.limiter.pause(options.perpBannedUntil)
  const log = options.log
  const catalog = createCatalog(markets)
  const quotes = createQuotes(markets, { log })
  const known = (ref: string) => catalog.has(ref)
  const deps = { markets, known, retryMs: tuning.retryMs, log }
  const bars = createBars(deps)
  const trades = createTrades(deps)
  const depth = createDepth(deps)
  // 没给存档（测试、不要落盘的入口）就用只在内存里的：强平与历史照样并进去，进程退出就没了。
  const store = options.derivatives ?? createDerivativesStore(undefined, log)
  const liquidations = createLiquidations({ markets, known, log, store })
  const tickers = createTickers(markets, catalog)
  const derivatives = createDerivatives(markets, store)
  const { account } = options
  const info = binanceInfo()

  // 整个连接器共用同一套连接与限频（限频按 IP 算，不按时钟或连接分），所以数据源对象不依赖传进来的时钟：币安没有回放能力，用的总是墙钟。
  const source = {
    feed: withResample(
      {
        getBars: bars.getBars,
        subscribeBars: bars.subscribeBars,
        getTrades: trades.getTrades,
        subscribeTrades: trades.subscribeTrades,
        subscribeDepth: depth.subscribeDepth,
        getLiquidations: liquidations.getLiquidations,
        subscribeLiquidations: liquidations.subscribeLiquidations,
      },
      { native: (symbol) => nativeIntervals(parseRef(symbol)?.product ?? 'spot') },
    ),
    async directory() {
      const instruments = await catalog.all()
      try {
        await quotes.load()
      } catch (error) {
        // 行情没取到不挡目录：品种能搜、能选，价格和涨跌随后由实时订阅补上。
        log?.('品种目录的 24 小时行情没取到', error)
      }
      const refs = new Set(instruments.map((item) => item.ref))
      const board = new Map([...quotes.snapshot()].filter(([ref]) => refs.has(ref)))
      return { instruments, quotes: board }
    },
    subscribeQuotes: quotes.subscribe,
    liquidationPrice: 'mark' as const,
    ...(account ? { account: account.feed } : {}),
    query: async (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => {
      if (dataset === CRYPTO_FUNDING.id || dataset === CRYPTO_OPEN_INTEREST.id)
        return derivatives(dataset, params, signal)
      if (dataset !== CRYPTO_TICKERS.id) throw new WireError('not_found', `币安没有数据集 ${dataset}`)
      return tickers(params, signal)
    },
  }
  // 回放取过的历史存在块缓存里（给了才有，#394 PR 5）：同一段第二次回放不再发请求；缓存在回放截断之内、数据源之外。
  const history = options.historyCache
    ? withHistoryCache(source.feed, options.historyCache, BINANCE_SOURCE_ID)
    : source.feed
  return {
    // 账户的能力跟着连接变；行情这部分是固定的
    info: () => (account ? binanceInfo(account) : info),
    ...(account ? { watch: (listener: () => void) => account.watch(listener) } : {}),
    open: () => source,
    replay: (clock) => ({
      history,
      feed: withHistoryReplay(history, clock, {
        finest: (symbol) => historyOf(symbol)?.finest ?? 'S1',
        tradesFrom: (symbol) => {
          const entry = historyOf(symbol)
          return entry?.tradesWindowMs ? { time: Date.now() - entry.tradesWindowMs, text: entry.text } : null
        },
      }),
      // 目录照实时的，24 小时行情是现在的、不是回放那一刻的，回放里不给。
      async directory() {
        return { instruments: await catalog.all(), quotes: new Map() }
      },
    }),
  }
}
