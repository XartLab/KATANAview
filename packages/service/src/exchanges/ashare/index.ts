// SPDX-License-Identifier: AGPL-3.0-only
// A 股公开数据连接（#462，决策记录 0030）：一个数据源适配器，供沪、深、北三个交易所（SourceInfo.venues），免 Key、只读。
// 上游都是公开网页接口，不是官方 API，随时会变，只做本机使用（#462 调研笔记第 0 节第 6 条）：
//   品种目录：通达信盘后包（directory.ts）加已上市新股（events.ts）；K 线：腾讯，北交所与腾讯失败时用东方财富（bars.ts）；实时行情：腾讯快照（quotes.ts）。
// 每家上游单独排队限频、单独熔断（http.ts）：东方财富串行至少 1.2 秒加抖动、腾讯至少 150 毫秒、通达信 1 秒（一天只下一个包）、新浪至少 5 秒、同花顺 1 秒加抖动。
//   东方财富按域名分五个请求口（push2ex、push2 一族、push2delay、datacenter-web、快讯），各自排队与熔断：2026-11-12 从境外出口实测，push2 一族
//   （push2、push2delay、push2his）连接超时、502、回一半断开，push2ex 与 datacenter-web 约 0.4 秒都回；共用一个口时 push2 连败三次的熔断
//   把涨停四池也一起停了，排在 15 秒超时后面的请求也跟着等（#1801 的超时调查）。每个口仍是 1.2 秒加抖动。
//   数据集（#441 的契约，跟踪票 #626）：涨停四池（pools.ts，东方财富 push2ex），和由它算出来的连板梯队、市场情绪（#631）；涨停原因 cn.limitUpReasons（reasons.ts，同花顺）和由它按「+」拆题材归并的题材热点 cn.themes（不另存档）；
//   全市场快照 cn.snapshot、主要指数 cn.indices（datasets.ts，腾讯快照）；复权因子 cn.adjustFactors（factors.ts，新浪）；
//   全市场盘口异动 cn.changes（changes.ts，东方财富 getAllStockChanges，#630）。
//   板块行情 cn.boards 与板块成分 cn.themeMembers（tencent-boards.ts，腾讯板块排行，#3124），板块涨幅轮动 cn.boardRankRotation（board-days.ts，腾讯板块日线，存档）；涨跌分布 cn.breadth（breadth.ts，东方财富 getTopicZDFenBu、ulist.np，#629）。
//   龙虎榜日榜 cn.dragonTiger 与席位 cn.dragonTigerSeats（dragon-tiger.ts，东方财富 datacenter-web，#628，日榜也存档）。
//   资金流向 cn.fundFlow、cn.stockFlow（sina-flow.ts，新浪资金流向页）；人气榜 cn.hotStocks（ths-hot.ts，同花顺热榜）；
//   分时 cn.intraday（intraday.ts，腾讯分时）；快讯 cn.news（news.ts，金十、财联社、东方财富归并）。这五个都不存档（#1801）。
//   A 股事件日历 cn.events（events.ts，东方财富 datacenter-web 的解禁、新股、分红、业绩预约、停复牌五张报表，#2699，不存档）。
//   按交易日取的（四池、涨停原因、龙虎榜日榜）每天存档到数据目录（archive.ts），给了 schedule 就按时存、启动补齐（daily.ts，#447）。
// 能力路由（#1614，router.ts / routing.ts）：对外还是这一个 ashare 数据源，里面按能力（目录、日K、分钟K、实时行情、复权因子、五档）把请求转给用户选的数据源，
// 默认全是内置的这一套；内置的实现（上面这些）只是其中一个 provider，其余 provider 经 AshareOptions.providers 接进来。数据集（query）一直由内置的取，不跟能力路由走。
// 内置盘口只有五档快照（depth.ts），没有逐笔和回放。
// 别的数据源照 exchanges/binance 的写法；这个目录里的东西只给 A 股用。

import { CAPABILITY_IDS, WireError, type Capability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_ADJUST_FACTORS, CN_INDICES, CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { CN_CHANGES } from '@katanaview/market/wire/cn/changes'
import { CN_BOARD_CHANGES } from '@katanaview/market/wire/cn/board-changes'
import { CN_REGIME } from '@katanaview/market/wire/cn/regime'
import { CN_EARNINGS } from '@katanaview/market/wire/cn/earnings'
import { CN_SHORT_TERM } from '@katanaview/market/wire/cn/short-term'
import { CN_MINUTE_FEATURES, CN_MINUTE_REPLAY } from '@katanaview/market/wire/cn/minute-signals'
import { CN_BOARDS, CN_BREADTH } from '@katanaview/market/wire/cn/boards'
import { CN_ABNORMAL_EDGE, CN_BOARD_RANK_ROTATION, CN_THEME_MEMBERS } from '@katanaview/market/wire/cn/cycle'
import { CN_DERIVED, CN_LADDER, CN_SENTIMENT } from '@katanaview/market/wire/cn/derived'
import {
  CN_DRAGON_TIGER,
  CN_DRAGON_TIGER_DATASETS,
  CN_DRAGON_TIGER_DAY,
  CN_DRAGON_TIGER_SEAT_TRADES,
  CN_DRAGON_TIGER_SEATS,
  CN_DRAGON_TIGER_STOCKS,
} from '@katanaview/market/wire/cn/dragon-tiger'
import { CN_FUND_FLOW, CN_STOCK_FLOW } from '@katanaview/market/wire/cn/flows'
import { CN_HOT_STOCKS, CN_KEY_NEWS, CN_NEWS } from '@katanaview/market/wire/cn/attention'
import { CN_DAILY_BARS, CN_INTRADAY } from '@katanaview/market/wire/cn/intraday'
import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { CN_TURNOVER_PROJECTION } from '@katanaview/market/wire/cn/turnover'
import { CN_LIMIT_UP_REASONS, CN_POOLS } from '@katanaview/market/wire/cn/pools'
import {
  CN_ANNOUNCEMENTS,
  CN_AUCTION,
  CN_AUCTION_QUEUE,
  CN_AUCTION_RECAP,
  CN_FUTURES,
  CN_FUTURES_OI,
  CN_GLOBAL_INDICES,
  CN_OVERSEAS,
} from '@katanaview/market/wire/cn/premarket'
import { CN_NEAR_LIMIT } from '@katanaview/market/wire/cn/near-limit'
import {
  CN_BOARD_MEMBERS,
  CN_NEW_HIGH,
  CN_PERIOD_RANK,
  CN_RPS,
  CN_RPS_POOL_DAYS,
  CN_EMOTION_STOCKS,
  CN_REGIME_HISTORY,
  CN_SENTIMENT_HISTORY,
} from '@katanaview/market/wire/cn/history'
import { CN_THEME_MATRIX, CN_THEMES } from '@katanaview/market/wire/cn/themes'
import { CN_EVENTS } from '@katanaview/market/wire/cn/events'
import { CN_CLOSE_COMPARE, CN_DAILY_DIGEST } from '@katanaview/market/wire/cn/digest'
import { cnThemeRows } from '@katanaview/market/cn-themes'
import { describeDataset, type DatasetTable } from '@katanaview/market/wire/dataset'
import { type Message, type Text } from '@katanaview/market/wire/message'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { withHistoryCache, type HistoryCache, type HistoryChunkAccept } from '@katanaview/market/history-cache'
import { checkMinuteRange, cnMinutePeriodOf } from '@katanaview/market/cn-minute-day'
import { type BarsRequest } from '@katanaview/market/datafeed'
import { limitPrices, previousTradingDay, rulesFor, tradingDayOn } from '@katanaview/market/rules'
import {
  cnFormulaScreenSteps,
  parseCnFormulaSettings,
  type CnFormulaScope,
  type CnFormulaStock,
  type CnFormulaTables,
} from '@katanaview/market/cn-formula-screen'
import { CN_FORMULA_COUNTS, CN_FORMULA_HITS, cnFormulaParamsSchema } from '@katanaview/market/wire/cn/formulas'
import { AUCTION_OPEN, liveReturns, pastReturns, PRE_OPEN_RETURNS, type DayLookup } from '@katanaview/market/cn-auction'
import { createAshareRouter, type AshareRouter } from './router.ts'
import {
  createRoutingStore,
  ashareProviderSet,
  rpmOfGap,
  type AshareProvider,
  type AshareProviderSet,
  type RoutingStore,
} from './routing.ts'
import { createArchive, settledAt } from './archive.ts'
import { TDX_LOCAL_PROVIDER_ID } from '../tdx-local/index.ts'
import { createLocalDays } from './local-days.ts'
import type { PollingSettings } from '../../refresh/settings.ts'
import { createBars } from './bars.ts'
import { boardMembersSpec, createBoardMembers, SINA_MEMBERS_URL } from './board-members.ts'
import type { DailyArchive } from '../../research/market-data.ts'
import { createDailyArchive } from './research-archive.ts'
import {
  createDayBars,
  createDayBarsStore,
  type DayBarsStore,
  createDayPackageFetcher,
  type DayBars,
  KEEP_DAYS,
  latestPackageDay,
  wantedDays,
} from './day-bars.ts'
import {
  boardOfRef,
  buildMatrixSteps,
  dayBarsSpecs,
  emotionAt,
  emotionStocksTable,
  endIndex,
  limitStateSteps,
  limitStatsAt,
  newHighCount,
  newHighJudged,
  newHighTable,
  rpsDay,
  periodRankTable,
  regimeDayAt,
  RPS_WINDOWS,
  rpsTable,
  nameAt,
  type LimitsOf,
  type Matrix,
  type Series,
} from './day-bars-calc.ts'
import { createEarnings, earningsSpec } from './earnings.ts'
import { createHeavyQueue, oncePerDay } from './heavy-queue.ts'
import { createRegime, regimeSpec } from './regime.ts'
import { createShortTerm, shortTermSpec } from './short-term.ts'
import { createSentimentHistory, sentimentHistorySpec, settledDay } from './sentiment-history.ts'
import { createMarketTrend, marketTrendSpecs } from './market-trend.ts'
import { CN_MARKET_STATS, CN_MARKET_TREND } from '@katanaview/market/wire/cn/market-stats'
import { bullSpecs, createBullHistory, isBullDataset } from './bull-history.ts'
import { createFinancials, EASTMONEY_F10_URL, financialsSpec } from './financials.ts'
import { createDailyDigest, dailyDigestSpecs, newLowCount } from './daily-digest.ts'
import { createRegimeHistory, indexChangesOf, regimeHistorySpec } from './regime-history.ts'
import type { SeriesStore } from './day-series.ts'
import { createDragonTiger, dragonTigerSpecs, EASTMONEY_DATACENTER_URL } from './dragon-tiger.ts'
import { boardChangesSpec, createBoardChanges } from './board-changes.ts'
import { boardRanksOf } from './board-ranks.ts'
import type { BoardIntradayStore } from './board-intraday.ts'
import { changesSpec, createChanges } from './changes.ts'
import { isCycleDataset } from './cycle-rows.ts'
import { createCycleTables, cycleSpecs } from './cycle-tables.ts'
import { boardDaysSpec, createBoardDays, TENCENT_BOARD_KLINE_URL } from './board-days.ts'
import { breadthSpec, createBreadth, EASTMONEY_ULIST_URL } from './breadth.ts'
import {
  createTencentBoards,
  tencentBoardsSpec,
  TENCENT_BOARD_MEMBERS_URL,
  TENCENT_BOARDS_URL,
  themeMembersSpec,
} from './tencent-boards.ts'
import { KEEP_DAYS as UPSTREAM_KEEP_DAYS, startDailyArchive, type DailyJob } from './daily.ts'
import { ABNORMAL_INDEX_BARS, abnormalEdgeSpec, createAbnormalEdge } from './abnormal-edge.ts'
import {
  AUCTION_LAST,
  auctionKey,
  auctionRecapSpec,
  auctionSpec,
  checkAuctionSnapshot,
  createAuction,
  matrixLimits,
} from './auction.ts'
import { createIndexHistory, INDEX_HISTORY_BARS } from './index-history.ts'
import { createLadderExtras } from './ladder-extras.ts'
import { createNearLimit, nearLimitSpec } from './near-limit.ts'
import { AUCTION_QUEUE_PREFIX, auctionQueueSpec, createAuctionQueue } from './auction-queue.ts'
import { auctionBaseDate, auctionBaseSpec, auctionBaseTable } from './auction-base.ts'
import { CN_AUCTION_BASE } from '@katanaview/market/wire/cn/auction-base'
import { CFFEX_URL, createCffex, futuresOISpec } from './cffex.ts'
import { announcementsSpec, CNINFO_QUERY_URL, createCninfo } from './cninfo.ts'
import { createEvents, eventsSpec } from './events.ts'
import {
  createGlobalQuotes,
  globalQuotesSpecs,
  SINA_FUTURES_KLINE_URL,
  SINA_QUOTE_HEADERS,
  SINA_QUOTE_URL,
} from './global-quotes.ts'
import { ashareDatasetSpecs, createDatasets, isMarketDataset, speedSpec } from './datasets.ts'
import { createIntradaySignals, intradaySignalsSpec } from './signals.ts'
import { CN_INTRADAY_SIGNALS, CN_SPEED } from '@katanaview/market/wire/cn/signals'
import { createPackageSource, directoryOfSteps } from './directory.ts'
import { createEastmoneyFund, EASTMONEY_FUND_URL } from './eastmoney-fund.ts'
import { createFactors, factorsSpec } from './factors.ts'
import { createEastmoney, EASTMONEY_KLINE_URL } from './eastmoney.ts'
import { createMarketInput } from './market-input.ts'
import { createProvider, UpstreamError, type Provider } from '../http.ts'
import type { LimiterIdentity, Metered } from '../rate-meter.ts'
import { beijingDate, NATIVE_INTERVALS, periodOf } from './periods.ts'
import { minuteLookbackStart } from './minute-history.ts'
import {
  closeOf,
  createPools,
  EASTMONEY_TOPIC_URL,
  isDerivedId,
  isPoolId,
  poolLack,
  POOLS_REFRESH_SECONDS,
  type PoolId,
  tradeDate,
} from './pools.ts'
import { createIntraday, intradaySpec, turnoverProjectionSpec } from './intraday.ts'
import { createDailyBars, dailyBarsSpec, referencePrices } from './daily-bars.ts'
import { createNews, newsSpec } from './news.ts'
import { ASHARE_MINUTE_ORIGIN, ashareMinuteLoader, createMinuteSignals, minuteSignalSpecs } from './minute-signals.ts'
import { CLS_NEWS_URL } from './cls.ts'
import { EASTMONEY_NEWS_URL } from './eastmoney-news.ts'
import { JIN10_NEWS_URL } from './jin10.ts'
import { createKeyNews, keyNewsSpec } from './key-news.ts'
import { createTdxcli } from '../tdxcli/index.ts'
import { createSinaBars, SINA_KLINE_URL } from './sina-bars.ts'
import { createQuoteSources } from './quote-sources.ts'
import { createQuotes } from './quotes.ts'
import { createDepth } from './depth.ts'
import { createLimitUpReasons, reasonsSpec, themeMatrixSpec, themesSpec } from './reasons.ts'
import { createSina, SINA_FACTOR_URL, SINA_HEADERS } from './sina.ts'
import { createSinaFlow, SINA_MONEYFLOW_URL, sinaFlowSpecs } from './sina-flow.ts'
import { ASHARE_VENUES, FIRST_TIME, parseRef, toInstrument } from './symbols.ts'
import { TDX_PACKAGE_URL } from './tdx-package.ts'
import { createTencent, QUOTE_BATCH, TENCENT_HEADERS, TENCENT_KLINE_HOSTS, TENCENT_QUOTE_URL } from './tencent.ts'
import { createThs, THS_HEADERS, THS_LIMIT_UP_URL } from './ths.ts'
import { createThemeMembership } from './theme-membership.ts'
import { createThsHot, THS_HOT_URL, thsHotSpec } from './ths-hot.ts'

export const ASHARE_SOURCE_ID = 'ashare'

export type { AshareEndpoints } from './endpoints.ts'
import type { AshareEndpoints } from './endpoints.ts'
import type { WriteLock } from '../../warehouse/write-lock.ts'

export const ASHARE_ENDPOINTS: AshareEndpoints = {
  tencentKline: TENCENT_KLINE_HOSTS,
  tencentQuote: TENCENT_QUOTE_URL,
  eastmoneyKline: EASTMONEY_KLINE_URL,
  sinaKline: SINA_KLINE_URL,
  eastmoneyTopic: EASTMONEY_TOPIC_URL,
  eastmoneyDatacenter: EASTMONEY_DATACENTER_URL,
  tencentBoards: TENCENT_BOARDS_URL,
  tencentBoardMembers: TENCENT_BOARD_MEMBERS_URL,
  tencentBoardKline: TENCENT_BOARD_KLINE_URL,
  eastmoneyUlist: EASTMONEY_ULIST_URL,
  tdxPackage: TDX_PACKAGE_URL,
  sinaFactor: SINA_FACTOR_URL,
  eastmoneyFund: EASTMONEY_FUND_URL,
  thsLimitUp: THS_LIMIT_UP_URL,
  thsHot: THS_HOT_URL,
  sinaMoneyflow: SINA_MONEYFLOW_URL,
  jin10News: JIN10_NEWS_URL,
  clsNews: CLS_NEWS_URL,
  eastmoneyNews: EASTMONEY_NEWS_URL,
  sinaQuote: SINA_QUOTE_URL,
  sinaFuturesKline: SINA_FUTURES_KLINE_URL,
  cffex: CFFEX_URL,
  cninfo: CNINFO_QUERY_URL,
  sinaMembers: SINA_MEMBERS_URL,
  eastmoneyF10: EASTMONEY_F10_URL,
}

export type AshareOptions = {
  endpoints?: AshareEndpoints
  /** 服务的数据目录：盘后包存在 ashare/tdx/ 下、每日存档在 ashare/archive/ 下；不给就每次启动重新下载、存档只在内存里。 */
  dataDir?: string
  /** 数据目录的写权限（history.writeLock，同一个目录开了两个服务时只有拿着锁的能写）；不给就是能写。 */
  writer?: WriteLock
  /** 按这个时钟每天定时存档、启动时补齐（daily.ts）；正式运行给墙钟。不给就不定时，只在有人取的时候顺手存。 */
  schedule?: ServiceClock
  /** 历史块缓存（history-store.ts，和币安回放共用一个）：只缓存日线，见 ashareAdapter。不给就每次问上游。 */
  historyCache?: HistoryCache
  fetch?: typeof fetch
  now?: () => number
  log?: (message: string, error?: unknown) => void
  /** 内置之外能给 A 股提供能力的数据源（#1614）：开发入口的模拟行情、本地通达信目录、按配置接的行情源；不给就只有内置的。 */
  providers?: AshareProviderSet
  /** 全市场日线存档的读写口；不给就按 dataDir 开一份（ashareAdapter 开好传进来，跟「本机日线」来源共用）。 */
  dayStore?: DayBarsStore
  tdxcliUrl?: string
  /** 能力路由的存取；不给就按 dataDir 建（ashare/routing.json，没有数据目录只在内存里）。 */
  routing?: RoutingStore
  /** 日序列存档（day-series.ts）：情绪走势读它里面存的涨跌分布；不给就没有上涨下跌家数。 */
  daySeries?: SeriesStore
  /**
   * 板块盘中快照的存取（board-intraday.ts，和包在外面的 withBoardIntraday 是同一份）：板块异动从里面现排每分钟的涨跌榜。
   * 不给就只按此刻的榜选板块。
   */
  boardIntraday?: Pick<BoardIntradayStore, 'load'>
  /** 实时行情与分钟线的轮询间隔、实时行情开关（#2926，设置页改的，每轮现读）；不给就是默认的 5 秒与 10 秒、开着。 */
  polling?: PollingSettings
}

/** 上证指数（沪的 000001 是指数，深的 000001 是平安银行，symbols.ts）。 */
const SSE_COMPOSITE = '000001.XSHG'
/**
 * 取指数日线的超时：同一次查询里等它，取不到就按原实现补 0（regime-history.ts）。
 * 依据：待定，起始值 15 s，没有实测；测量票 #2655（用户机器上冷取 265 根日线 20 次，按 p95 定）。
 */
const INDEX_TIMEOUT_MS = 15_000
const unsupported = (text: Message): Capability => ({ ok: false, reason: { code: 'source_unsupported', text } })

export function ashareInfo(): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS)
    capabilities[id] = unsupported(/*i18n*/ { id: 'service.ashare.noData', message: 'A 股公开数据没有这项数据' })
  capabilities.directory = { ok: true }
  // 复权（#460）：腾讯、东方财富取的都是不复权价，前、后复权由新浪的后复权因子（cn.adjustFactors）在服务里按比例算。
  // 股票用新浪的因子，ETF、LOF 由东方财富的分红与拆分折算记录合成（factors.ts）；指数没有除权，复权了也不变。
  capabilities.bars = { ok: true, intervals: { list: NATIVE_INTERVALS, synthesized: [] }, adjust: true }
  capabilities.quotes = { ok: true }
  capabilities.query = { ok: true }
  capabilities.trades = unsupported(/*i18n*/ { id: 'service.ashare.noTrades', message: 'A 股公开数据这一版还没接逐笔' })
  capabilities.depth = unsupported(
    /*i18n*/ { id: 'service.ashare.noDepth', message: 'A 股公开数据这一版还没接订单簿（腾讯快照只有五档）' },
  )
  capabilities.replay = unsupported(/*i18n*/ { id: 'service.ashare.noReplay', message: 'A 股公开数据这一版还没接回放' })
  capabilities.account = unsupported(
    /*i18n*/ { id: 'service.ashare.noAccount', message: 'A 股公开数据只有行情，没有账户' },
  )
  capabilities.trading = unsupported(
    /*i18n*/ { id: 'service.ashare.noTrading', message: 'A 股公开数据只有行情，不能下单' },
  )
  return {
    id: ASHARE_SOURCE_ID,
    venues: [...ASHARE_VENUES],
    name: /*i18n*/ { id: 'service.ashare.name', message: 'A 股公开数据' },
    scope: /*i18n*/ { id: 'service.ashare.scope', message: '沪深京股票、ETF、指数' },
    note: /*i18n*/ {
      id: 'service.ashare.note',
      message: '腾讯、东方财富、同花顺、新浪和通达信官网的网页数据，不是官方接口，随时可能变，只供个人研究',
    },
    firstTime: FIRST_TIME,
    state: 'ready',
    capabilities,
    datasets: [...CN_POOLS, ...CN_DERIVED]
      .map((definition) =>
        describeDataset(definition, {
          refresh: { kind: 'interval', seconds: POOLS_REFRESH_SECONDS },
          origin: {
            provider: 'eastmoney',
            official: false,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数据集的出处说明：界面只用 provider 和 official（src/analysis/cite-source.ts），没有显示 note
            note: '东方财富公开网页接口，不是官方接口，随时可能变；上游只留约 30 天',
          },
        }),
      )
      .concat(
        reasonsSpec(),
        themesSpec(),
        themeMatrixSpec(),
        dragonTigerSpecs(),
        ashareDatasetSpecs(),
        factorsSpec(),
        changesSpec(),
        boardChangesSpec(),
        tencentBoardsSpec(),
        themeMembersSpec(),
        boardDaysSpec(),
        breadthSpec(),
        sinaFlowSpecs(),
        thsHotSpec(),
        intradaySpec(),
        ...minuteSignalSpecs(ASHARE_MINUTE_ORIGIN),
        turnoverProjectionSpec(),
        newsSpec(),
        keyNewsSpec('jin10+cls+eastmoney+cninfo'),
        globalQuotesSpecs(),
        futuresOISpec(),
        announcementsSpec(),
        auctionSpec(),
        auctionQueueSpec(),
        nearLimitSpec(),
        auctionRecapSpec(),
        auctionBaseSpec(),
        dayBarsSpecs(),
        bullSpecs({
          provider: 'tdx',
          official: false,
          note: 'Derived from the local archive of Tongdaxin end-of-day packages (latest ~260 trading days) and the archived Tonghuashun limit-up reasons',
        }),
        abnormalEdgeSpec(),
        boardMembersSpec(),
        sentimentHistorySpec(),
        regimeSpec(),
        earningsSpec(),
        shortTermSpec(),
        marketTrendSpecs(),
        // 日 K（#2661）
        dailyBarsSpec(),
        financialsSpec(),
        eventsSpec(),
        dailyDigestSpecs(),
        intradaySignalsSpec(),
        speedSpec(),
        regimeHistorySpec(),
        cycleSpecs(),
      ),
  }
}

/** 上游的失败换成线上的原因（#441）：前端照原样显示原因，不当成空表。 */
async function withReason(run: () => Promise<DatasetTable>): Promise<DatasetTable> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof UpstreamError)
      throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
    throw error
  }
}

/** 几个请求口的最小间隔（毫秒），出处写在用到它们的地方（#447 调研笔记的限频）；「重新检测」由它们推出每分钟几次。 */
const TENCENT_GAP_MS = 150
const EASTMONEY_GAP_MS = 1200
const TDX_GAP_MS = 1000
const SINA_GAP_MS = 5000

/** 内置的 A 股公开数据：provider 声明它给哪些能力，数据集的取表另给（不跟能力路由走）。 */
type AshareBuiltin = {
  references: ReturnType<typeof referencePrices>
  provider: AshareProvider
  query: NonNullable<ServedSource['query']>
  /** 全市场日线存档给脚本扫描的读口（research-archive.ts）。 */
  dailyArchive: DailyArchive
  /** 各请求口与经它取的数据集（#3002，「数据」面板的限速排队读它们的快照）。 */
  limiters: readonly (LimiterIdentity & { meter: Metered })[]
  dayBars: DayBars
}

/** A 股的 K 线在仓库里的 schema：分钟、小时、日（bars.ts 给的周期，周、月由日线合成，不另存）。 */
const ASHARE_BAR_SCHEMAS = ['ohlcv-1m', 'ohlcv-1h', 'ohlcv-1d']

/** 自动换的几家上游给人看的名字。 */
const UPSTREAM_NAMES: Readonly<Record<string, Text>> = {
  tencent: /*i18n*/ { id: 'service.ashare.upstream.tencent', message: '腾讯' },
  sina: /*i18n*/ { id: 'service.ashare.upstream.sina', message: '新浪' },
  eastmoney: /*i18n*/ { id: 'service.ashare.upstream.eastmoney', message: '东方财富' },
}

function ashareBuiltin(options: AshareOptions = {}): AshareBuiltin {
  const endpoints = options.endpoints ?? ASHARE_ENDPOINTS
  // 熔断原因里「暂停到几点」写北京时间（A 股的钟，UTC+8、没有夏令时；#1801：原先写 UTC，看 A 股的人对不上）。
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进失败原因的时区名，同下面各请求口的名字
  const common = { fetch: options.fetch, now: options.now, zone: { name: '北京时间', offsetMs: 8 * 3_600_000 } }
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const tencentProvider = createProvider({ ...common, name: '腾讯行情', gapMs: TENCENT_GAP_MS })
  const tencentCooling = new Map<string, number>()
  const tencent = createTencent(
    tencentProvider,
    { kline: endpoints.tencentKline, quote: endpoints.tencentQuote },
    options.now,
    tencentCooling,
  )
  // 东方财富按域名分请求口（见文件头）：每个口串行、至少 1.2 秒加抖动（#447 调研笔记第 2 节的限频）。名字拼进失败原因，看得出是哪一族坏了。
  const eastmoneyOf = (name: string) => createProvider({ ...common, name, gapMs: EASTMONEY_GAP_MS, jitterMs: 400 })
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const eastmoneyQuote = eastmoneyOf('东方财富行情（push2）')
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  const eastmoneyCounts = eastmoneyOf('东方财富行情（push2delay）')
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  const eastmoneyTopic = eastmoneyOf('东方财富涨停池（push2ex）')
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  const eastmoneyData = eastmoneyOf('东方财富数据中心')
  // 财务报表在另一个域名（datacenter.eastmoney.com/securities），单开一个口，坏了不连累龙虎榜。
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  const eastmoneyF10 = eastmoneyOf('东方财富 F10')
  const financials = createFinancials(eastmoneyF10, { url: endpoints.eastmoneyF10, now: options.now })
  const eastmoney = createEastmoney(eastmoneyQuote, endpoints.eastmoneyKline)
  const archive = createArchive({
    dataDir: options.dataDir,
    writer: options.writer,
    now: options.now,
    log: options.log,
  })
  // 情绪分的全市场行情（market-input.ts）：后台取，用到的几张表在下面建好之后才会被调到。
  const marketInput = createMarketInput({
    now: options.now,
    log: options.log,
    load: async () => {
      const [snapshot, indices] = await Promise.all([
        datasets.query(CN_SNAPSHOT.id, {}),
        datasets.query(CN_INDICES.id, {}),
      ])
      // 两张板块表走同一个串行队列，一张一张取。
      const concepts = await boards.boards('concept')
      const industries = await boards.boards('industry')
      return { snapshot, indices, concepts, industries }
    },
  })
  const pools = createPools(eastmoneyTopic, {
    url: endpoints.eastmoneyTopic,
    now: options.now,
    archive,
    market: marketInput,
    // 涨停原因与每分钟的价格在下面建好，这里调用时已经在了。
    extras: createLadderExtras({
      reasons: (date) => reasons.query(date),
      trails: (date) => nearLimit.query(date),
      log: options.log,
    }),
  })
  const changes = createChanges(eastmoneyTopic, { url: endpoints.eastmoneyTopic, now: options.now })
  const boards = createTencentBoards({
    isMainlineIndustry: async (name) =>
      (await membership.load())?.industry.some(([, label]) => label === name) ?? false,
    ...common,
    endpoints,
    streaks: async (date) =>
      new Map(
        (await pools.query('cn.limitUp', date)).rows.map((row) => [String(row.symbol), Number(row.streak)] as const),
      ),
  })
  const boardDays = createBoardDays({
    ...common,
    url: endpoints.tencentBoardKline,
    archive,
    boards: boards.boards,
    log: options.log,
  })
  if (options.schedule) boardDays.schedule(options.schedule)
  const breadth = createBreadth(
    { topic: eastmoneyTopic, counts: eastmoneyCounts },
    { topicUrl: endpoints.eastmoneyTopic, ulistUrl: endpoints.eastmoneyUlist, now: options.now },
  )
  // 同花顺的涨停揭秘与热榜共用一个请求口（每家一个口）。
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const thsProvider = createProvider({ ...common, name: '同花顺', gapMs: 1000, jitterMs: 300, headers: THS_HEADERS })
  const reasons = createLimitUpReasons({ ths: createThs(thsProvider, endpoints.thsLimitUp), now: options.now, archive })
  const hot = createThsHot(thsProvider, { url: endpoints.thsHot, now: options.now })
  const news = createNews({ ...common, endpoints, crawlerUrl: process.env.KATANA_HOT_CRAWLER_URL })
  const dragonTiger = createDragonTiger(eastmoneyData, {
    url: endpoints.eastmoneyDatacenter,
    now: options.now,
    archive,
    limitUp: (date) => pools.query('cn.limitUp', date),
    reasons: (date) => reasons.query(date),
  })
  if (options.schedule) {
    const poolJobs = (['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const).map(
      (id: PoolId): DailyJob => ({ key: id, load: (date) => pools.query(id, date), lack: poolLack }),
    )
    startDailyArchive({
      clock: options.schedule,
      archive,
      jobs: [
        ...poolJobs,
        { key: CN_LIMIT_UP_REASONS.id, load: (date) => reasons.query(date) },
        { key: CN_DRAGON_TIGER.id, load: (date) => dragonTiger.archiveDaily(date) },
        {
          key: CN_NEAR_LIMIT.id,
          load: (date) => nearLimit.query(date),
          latestOnly: true,
          urgent: true,
          lack: (table) => table.source.incomplete,
        },
      ],
      auction: (date) => pools.query('cn.prevLimitUp', date),
      auctionSnapshot: async (date, minute) => {
        const { table, queue } = await datasets.fresh()
        checkAuctionSnapshot(date, table)
        // 挂单这份没存成不连累竞价快照：那一分钟过去就补不回来了。
        // 09:25 之后补取的只为成交额：撮合后的盘口不是竞价挂单。
        if (minute <= AUCTION_LAST)
          await archive
            .write(date, `${AUCTION_QUEUE_PREFIX}${auctionKey(minute)}`, queue)
            .catch((error: unknown) => options.log?.('A 股存档：竞价挂单没存成', error))
        return table
      },
      log: options.log,
    })
  }
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const tdxProvider = createProvider({ ...common, name: '通达信盘后包', gapMs: TDX_GAP_MS, timeoutMs: 90_000 })
  // 全市场的计算都走这一队，段与段之间让出事件循环（#3465）。
  const heavy = createHeavyQueue()
  const packages = createPackageSource({
    heavy,
    tdx: tdxProvider,
    dataDir: options.dataDir,
    url: endpoints.tdxPackage,
    now: options.now,
    log: options.log,
  })
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const sinaKlineProvider = createProvider({ ...common, name: '新浪 K 线', gapMs: 250, jitterMs: 100 })
  const bars = createBars({
    tencent,
    sina: createSinaBars(sinaKlineProvider, endpoints.sinaKline, SINA_QUOTE_HEADERS),
    eastmoney,
    now: options.now,
    polling: options.polling,
    log: options.log,
  })
  // 实时与五档：腾讯在前、新浪备用，自动换（quote-sources.ts）。新浪这条口跟外盘的（下面的 sinaQuoteProvider）分开：外盘要一个个排几十个，不能挡着换源。
  const quoteSources = createQuoteSources({
    tencent,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    sina: createProvider({ ...common, name: '新浪行情（A 股）', gapMs: 250, jitterMs: 100 }),
    sinaUrl: endpoints.sinaQuote,
    sinaHeaders: SINA_QUOTE_HEADERS,
    now: options.now,
    log: options.log,
  })
  const quotes = createQuotes({ tencent: quoteSources, now: options.now, log: options.log, polling: options.polling })
  // 五档（#2768）：腾讯行情快照里的五档，单只轮询与涨跌停池的批量取共用（depth.ts）。
  const depth = createDepth({ tencent: quoteSources, now: options.now, log: options.log })
  const datasets = createDatasets({
    tencent,
    latestPackage: packages.latest,
    // 指数那天的日 K（明日验证，#2755）：同一套不复权日 K，到那天为止取两根（前一根给涨跌幅）。
    indexBars: async (symbol, date) => {
      const loaded = await bars.getBarsFrom({
        symbol,
        interval: 'D',
        end: Date.parse(`${date}T00:00:00Z`),
        limit: 2,
        signal: new AbortController().signal,
      })
      return {
        provider: loaded.provider,
        fallback: loaded.fallback,
        bars: loaded.bars.map((bar) => ({
          date: new Date(bar.time).toISOString().slice(0, 10),
          close: bar.close,
          amount: null,
        })),
      }
    },
    now: options.now,
  })
  const intraday = createIntraday({ tencent, now: options.now })
  // 一百来只的分时单开一条队（跟全市场报价不是一个域名）：排在同一条里，要跟一百多个报价请求轮着等，2026-12-25 实测两分半以上。
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const nearProvider = createProvider({ ...common, name: '腾讯分时', gapMs: TENCENT_GAP_MS })
  const nearTencent = createTencent(
    nearProvider,
    { kline: endpoints.tencentKline, quote: endpoints.tencentQuote },
    options.now,
    tencentCooling,
  )
  const nearLimit = createNearLimit({
    tencent: nearTencent,
    near: datasets.near,
    prevLimitUp: (date) => pools.query('cn.prevLimitUp', date),
    archive,
    now: options.now,
    log: options.log,
  })
  // 盘中分钟信号（#3043）：腾讯分时加一分钟 K（同一套 K 线取数，腾讯失败转东方财富），读数与回放在市场包算。
  const minuteSignals = createMinuteSignals({
    load: ashareMinuteLoader({
      tencent,
      minuteBars: async (symbol, request) => (await bars.getBarsFrom({ symbol, interval: 'M1', ...request })).bars,
      dailyBars: async (symbol, request) => (await bars.getBarsFrom({ symbol, interval: 'D', ...request })).bars,
      localBars: () => {
        const tdx = options.providers?.list().find((provider) => provider.id === TDX_LOCAL_PROVIDER_ID)
        if (!tdx || tdx.unavailable?.('bars.minute')) return null
        const { feed } = tdx.open(options.schedule ?? { now: options.now ?? Date.now, every: () => () => {} })
        return feed ? (symbol, request) => feed.getBars({ symbol, interval: 'M1', ...request }) : null
      },
      now: options.now,
    }),
    now: options.now,
    provider: 'tencent',
    origin: ASHARE_MINUTE_ORIGIN,
  })
  // 新浪限频很严：串行、至少隔 5 秒（sina.ts）；复权因子与资金流向共用这一个口。
  const sinaProvider = createProvider({
    ...common,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    name: '新浪财经',
    gapMs: SINA_GAP_MS,
    jitterMs: 1000,
    headers: SINA_HEADERS,
  })
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const eastmoneyFund = eastmoneyOf('东方财富基金资料')
  const factors = createFactors({
    sina: createSina(sinaProvider, endpoints.sinaFactor),
    fund: createEastmoneyFund(eastmoneyFund, endpoints.eastmoneyFund),
    // 基金事件要前收：生效前最后一根不复权日线，不给起点，取数会一段段往前找到为止（走下面的块缓存）。plain 在下面建好，这里调用时它已经在了。
    dailyBars: (ref, end) =>
      plain.getBars({ symbol: ref, interval: 'D', end, limit: 1, signal: new AbortController().signal }),
    now: options.now,
  })
  const flows = createSinaFlow(sinaProvider, { url: endpoints.sinaMoneyflow, now: options.now })
  // 外盘、全球指数、国内期货用新浪行情接口（hq.sinajs.cn，与上面复权因子的 finance.sina.com.cn 不是同一个域名、限频另算）：一个请求口，
  // 串行、至少隔 250 毫秒加抖动（自定：这个域名没有限频文档，期货日线 42 个品种要一个一个取，5 秒一个要三分半；4 次每秒是公开接口里常见的礼貌上限）。
  const sinaQuoteProvider = createProvider({
    ...common,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    name: '新浪行情',
    gapMs: 250,
    jitterMs: 100,
    headers: SINA_QUOTE_HEADERS,
  })
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
  const tencentGlobal = createProvider({ ...common, name: '腾讯行情（外盘）', gapMs: 150 })
  const globalQuotes = createGlobalQuotes(
    { tencent: tencentGlobal, sina: sinaQuoteProvider },
    {
      tencentUrl: endpoints.tencentQuote,
      sinaQuoteUrl: endpoints.sinaQuote,
      sinaKlineUrl: endpoints.sinaFuturesKline,
      tencentHeaders: TENCENT_HEADERS,
      now: options.now,
    },
  )
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  const cffexProvider = createProvider({ ...common, name: '中金所', gapMs: 1000 })
  const cffex = createCffex(cffexProvider, { url: endpoints.cffex, now: options.now })
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  const cninfoProvider = createProvider({ ...common, name: '巨潮资讯', gapMs: 1000 })
  const cninfo = createCninfo(cninfoProvider, { url: endpoints.cninfo, now: options.now })
  const keyNews = createKeyNews({
    news: news.ways,
    announcements: () => withReason(() => cninfo.latest()),
  })
  const auctionQueue = createAuctionQueue({ archive, now: options.now })
  const auction = createAuction({
    archive,
    now: options.now,
    // 层级：那天的昨日涨停池（经存档），不在池里的是 0 板。
    prevStreaks: async (date) => {
      const table = await pools.query('cn.prevLimitUp', date)
      return {
        value: new Map(
          table.rows.map((row) => [String(row.symbol), typeof row.prevStreak === 'number' ? row.prevStreak : 1]),
        ),
        availableAt: table.availableAt,
      }
    },
    // 题材：上一个交易日的涨停原因（同花顺，cn.themes 的同一来源，经存档）；只有昨日涨停的票有。
    themes: async (date) => {
      const table = await reasons.query(previousTradingDay(date, 'cn'))
      return {
        value: new Map(
          table.rows.flatMap((row): [string, string][] =>
            typeof row.reasons === 'string' && row.reasons ? [[String(row.symbol), row.reasons]] : [],
          ),
        ),
        availableAt: table.availableAt,
      }
    },
    // 涨跌停口径：规则表加全市场日线存档里的上市日与昨收（auction.ts 的 matrixLimits）；存档是本机的，拿得到的时刻记成取数时刻（同 periodRankTable）。
    limits: async (date) => {
      const matrix = await matrixOf()
      return {
        value: matrixLimits(
          matrix,
          date,
          (ref, name) => {
            const parsed = parseRef(ref)
            return parsed ? toInstrument(parsed, name) : null
          },
          (instrument, day) => rulesFor(instrument, closeOf(day)),
        ),
        availableAt: (options.now ?? Date.now)(),
      }
    },
    // 收益对照：那天还没定稿（15:05 之前）读此刻的全市场快照（现价）；定了读全市场日线存档的那天与下一个交易日（下一个交易日没定稿是 pending）。
    // 拿得到的时刻：现价是那份快照的 availableAt；日线存档是本机的，记成取数时刻。
    returns: async (date) => {
      const at = (options.now ?? Date.now)()
      // 09:30 开盘之前：当天的开盘到收盘、全天都还没有（快照里的现价就是竞价价）。
      if (at < Date.parse(`${date}T00:00:00Z`) - 8 * 3_600_000 + AUCTION_OPEN * 60_000)
        return { value: () => PRE_OPEN_RETURNS, availableAt: at }
      if (at < settledAt(date)) {
        const table = await datasets.query('cn.snapshot', {})
        const live = new Map(table.rows.map((row) => [String(row.symbol), row]))
        const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
        return {
          value: (symbol: string, openPrice: number | null) => {
            const row = live.get(symbol)
            return liveReturns(num(row?.last), num(row?.changePercent), openPrice)
          },
          availableAt: table.availableAt,
        }
      }
      const matrix = await matrixOf()
      const index = matrix.calendar.indexOf(date)
      // 下一个交易日按日历算（存档的日历只到最近一个盘后包，次日还没进存档时它不在里面）。
      const nextDate = tradingDayOn(
        new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10),
        'cn',
      )
      const nextIndex = matrix.calendar.indexOf(nextDate)
      const byRef = new Map(matrix.series.map((series) => [series.ref, series]))
      const look = (series: (typeof matrix.series)[number] | undefined, i: number): DayLookup => {
        const open = series?.open[i]
        const ok = series && Number.isFinite(open) && open! > 0
        return {
          stored: i >= 0 && matrix.stored[i] === true,
          bar: ok ? { open: open!, close: series.close[i]!, prev: series.prev[i]! } : null,
        }
      }
      return {
        value: (symbol: string) => {
          const series = byRef.get(symbol)
          return pastReturns(look(series, index), at < settledAt(nextDate) ? 'pending' : look(series, nextIndex))
        },
        availableAt: at,
      }
    },
  })
  // A 股事件日历（events.ts）：东方财富 datacenter-web，跟龙虎榜同一个请求口。
  const events = createEvents(eastmoneyData, { url: endpoints.eastmoneyDatacenter, now: options.now })
  // 第一次取要排队问十几次上游：服务起来就在后台取好，用户打开看板时已经有了（带 schedule 的正式服务才取，测试与模拟源不碰上游）。
  if (options.schedule) events.warm()
  // 全市场日线存档（day-bars.ts）：开着定时的才在后台回补；算区间涨跌、RPS、百日新高、情绪走势里的新高只数。
  const dayStore =
    options.dayStore ??
    createDayBarsStore({ dataDir: options.dataDir, writer: options.writer, now: options.now, log: options.log })
  const references = referencePrices(dayStore, options.log)
  const dailyBars = createDailyBars({ bars, references, now: options.now })
  const dayBars = createDayBars({
    store: dayStore,
    fetchDay: createDayPackageFetcher(tdxProvider, endpoints.tdxPackage, heavy),
    now: options.now,
    log: options.log,
  })
  if (options.schedule) dayBars.start(options.schedule)
  const matrices = new WeakMap<object, Promise<Matrix>>()
  /** 全市场日线存档摆成矩阵；存档里一天都没有就抛原因（后台还在回补）。 */
  /** calendar 是调用方要比的交易日（从早到晚）：早于默认 260 天窗口时按它另读另摆。 */
  async function matrixOf(calendar?: readonly string[]): Promise<Matrix> {
    const recent = wantedDays(latestPackageDay((options.now ?? Date.now)())).reverse()
    const older = calendar !== undefined && calendar[0]! < recent[0]!
    const files = await dayBars.load(older ? calendar[0] : undefined)
    if (files.length === 0)
      throw new WireError(
        'source_error',
        '全市场日线存档里还没有数据：服务在后台从通达信盘后包回补最近 260 个交易日（约 1 小时），回补完才有区间涨跌、RPS 与百日新高；没开定时存档（没有数据目录）的不回补',
        options.schedule
          ? { code: 'preparing', text: '全市场日线正在回补，约 1 小时' }
          : { code: 'not_ready', text: '没开定时存档（没有数据目录），不回补全市场日线' },
      )
    if (older) return heavy.steps(() => buildMatrixSteps(calendar, files))
    let matrix = matrices.get(files)
    if (!matrix) {
      matrix = heavy.steps(() => buildMatrixSteps(recent, files))
      matrices.set(files, matrix)
      matrix.catch(() => matrices.delete(files))
    }
    return matrix
  }
  // 情绪周期、主线、日线梯队共用日线存档，阶段与主线还要东方财富的板块成分。
  const membership = createThemeMembership(eastmoneyData, {
    url: endpoints.eastmoneyDatacenter,
    dataDir: options.dataDir,
    now: options.now,
    log: options.log,
  })
  if (options.schedule) membership.start(options.schedule)
  const cycles = createCycleTables({
    matrix: matrixOf,
    noLimitDays: (matrix) => limitRulesOf(matrix).noLimitDays,
    membership,
    now: options.now,
  })
  /**
   * 一份矩阵的涨跌停规则：limitsOf 是某只票某天的涨跌停价（那天不设涨跌幅、认不出品种是 null），noLimitDays 是上市头几天不设涨跌幅的天数。
   * 涨停推算（statesOf）与选股公式（#2733）共用这一套：涨跌停价用规则表（rulesFor）与取整（limitPrices），同下单与图上画的是一套。
   */
  const limitRuleCache = new WeakMap<Matrix, { limitsOf: LimitsOf; noLimitDays: (series: Series) => number }>()
  function limitRulesOf(matrix: Matrix) {
    let rules = limitRuleCache.get(matrix)
    if (!rules) {
      const instruments = new Map<string, ReturnType<typeof toInstrument>>()
      const instrumentOf = (ref: string, name: string) => {
        const key = ref + name
        if (!instruments.has(key)) {
          const symbol = parseRef(ref)
          instruments.set(key, symbol ? toInstrument(symbol, name) : null)
        }
        return instruments.get(key) ?? null
      }
      // 规则按日期分层（如 ST 涨跌幅改的那天）：一只票在存档两头的涨跌幅一样，中间就都是它，不用每天查一遍规则表
      // （5200 只 × 260 天逐天查实测 5.4 秒，会卡住服务；这样是一只票查两次）。两头不一样的才逐天查。
      const firstDay = matrix.calendar[0]
      const lastDay = matrix.calendar.at(-1)
      const steady = new Map<string, { priceLimitPercent: number | null } | 'varies'>()
      const steadyOf = (ref: string, name: string) => {
        const key = ref + name
        let known = steady.get(key)
        if (known === undefined) {
          const instrument = instrumentOf(ref, name)
          const head = instrument && firstDay ? rulesFor(instrument, closeOf(firstDay)) : null
          const tail = instrument && lastDay ? rulesFor(instrument, closeOf(lastDay)) : null
          known =
            head && tail && head.priceLimitPercent === tail.priceLimitPercent
              ? { priceLimitPercent: tail.priceLimitPercent }
              : 'varies'
          steady.set(key, known)
        }
        return known
      }
      rules = {
        limitsOf: (series, date, prevClose, at) => {
          const name = nameAt(series, at)
          const instrument = instrumentOf(series.ref, name)
          if (!instrument) return null
          const known = steadyOf(series.ref, name)
          const found = known === 'varies' ? rulesFor(instrument, closeOf(date)) : known
          return found ? limitPrices(found, prevClose, instrument.tickSize) : null
        },
        noLimitDays: (series) => {
          const first = series.names[0]
          if (!first) return 0
          const instrument = instrumentOf(series.ref, first.name)
          return (
            (instrument ? rulesFor(instrument, closeOf(matrix.calendar[first.at]))?.noLimitListingDays : undefined) ?? 0
          )
        },
      }
      limitRuleCache.set(matrix, rules)
    }
    return rules
  }
  const limitStateCache = new WeakMap<Matrix, Promise<Uint8Array[]>>()
  /** 每只票每一天收在哪（涨停、炸板、跌停），一份矩阵算一次。 */
  function statesOf(matrix: Matrix): Promise<Uint8Array[]> {
    let states = limitStateCache.get(matrix)
    if (!states) {
      const { limitsOf, noLimitDays } = limitRulesOf(matrix)
      states = heavy.steps(() => limitStateSteps(matrix, limitsOf, noLimitDays))
      limitStateCache.set(matrix, states)
      states.catch(() => limitStateCache.delete(matrix))
    }
    return states
  }
  // 往日的结果按（矩阵、那天）只算一次（#3465）：情绪走势、汇总、看板来回问的是同一批日子。
  const newHighOf = oncePerDay(
    heavy,
    () => null,
    (matrix: Matrix, end) => {
      const judged = newHighJudged(matrix, end)
      return { judged, count: newHighCount(matrix, end, judged) }
    },
  )
  const regimeDayOf = oncePerDay(heavy, statesOf, (matrix: Matrix, end, states) =>
    regimeDayAt(matrix, states, end, null),
  )
  const limitStatsOf = oncePerDay(heavy, statesOf, (matrix: Matrix, end, states) => limitStatsAt(matrix, states, end))
  /** 某天的情绪曲线（#2703）；那天没有日线存档是 null。 */
  const emotionOf = oncePerDay(heavy, statesOf, (matrix: Matrix, end, states) =>
    emotionAt(matrix, states, end, limitRulesOf(matrix).noLimitDays),
  )
  /**
   * 选股公式（#2733）的两张表：每份矩阵按（终点、范围、阈值）记几份，换阈值、来回切范围不重算（全市场一次约一两秒）。
   * 上市头几天（存档头一天之后才出现的票，前 noLimitDays 个交易日）当不设涨跌幅，公式从那之后才算，同涨停推算。
   */
  const formulaCache = new WeakMap<Matrix, Map<string, Promise<CnFormulaTables>>>()
  function formulaTables(
    matrix: Matrix,
    end: number,
    scope: CnFormulaScope,
    settingsText: string,
  ): Promise<CnFormulaTables> {
    let tables = formulaCache.get(matrix)
    if (!tables) {
      tables = new Map()
      formulaCache.set(matrix, tables)
    }
    const key = `${end}|${scope}|${settingsText}`
    let found = tables.get(key)
    if (!found) {
      const settings = parseCnFormulaSettings(settingsText)
      if (settings === null)
        throw new WireError('invalid_request', '参数不对：settings 要是 { 公式编号: { 阈值名: 数 } } 的 JSON')
      const { limitsOf, noLimitDays } = limitRulesOf(matrix)
      const firstStored = matrix.stored.indexOf(true)
      const stocks: CnFormulaStock[] = matrix.series.map((series) => {
        const first = series.close.findIndex((value) => Number.isFinite(value) && value > 0)
        const skipUntil = first > firstStored ? first + noLimitDays(series) : 0
        return {
          ref: series.ref,
          name: nameAt(series, end),
          nameAt: (at) => nameAt(series, at),
          board: boardOfRef(series.ref),
          open: series.open,
          high: series.high,
          low: series.low,
          close: series.close,
          prev: series.prev,
          volume: series.volume,
          amount: series.amount,
          limitsOf: (at) => (at < skipUntil ? null : limitsOf(series, matrix.calendar[at], series.prev[at], at)),
        }
      })
      const kept = tables
      found = heavy.steps(function* () {
        const started = performance.now()
        const computed = yield* cnFormulaScreenSteps(
          { calendar: matrix.calendar, stored: matrix.stored, stocks },
          { end, scope, settings },
        )
        const elapsedMs = Math.round(performance.now() - started)
        return { ...computed, counts: computed.counts.map((row) => ({ ...row, elapsedMs })) }
      })
      found.catch(() => kept.delete(key))
      // 依据：配置——一份结果约一两 MB，8 份够换阈值、切范围、回放几天来回看。
      if (tables.size >= 8) tables.delete(tables.keys().next().value!)
      tables.set(key, found)
    }
    return found
  }
  async function matrixAt(date: string | undefined) {
    const matrix = await matrixOf()
    const end = endIndex(matrix, date)
    if (end === null)
      throw new WireError(
        'source_error',
        `${date} 这一天没有全市场日线存档（只存最近 260 个交易日，没存到的日子补不回来）`,
        { code: 'source_unsupported', text: `${date} 没有日线存档` },
      )
    return { matrix, end }
  }
  // 历史牛股（#2990）：同一份日线矩阵，题材读涨停原因的每日存档（上游只留约 30 天，存档里有几天就用几天）。
  const bullHistory = createBullHistory({
    matrixAt,
    noLimitDays: (matrix) => limitRulesOf(matrix).noLimitDays,
    readReasons: async (date) => (await archive.read(date, CN_LIMIT_UP_REASONS.id))?.rows ?? null,
    now: () => (options.now ?? Date.now)(),
    provider: 'tdx',
  })
  // 盘中异动聚合（#2689）：缓存的全市场快照 + 日线存档的前 59 天收盘。
  const intradaySignals = createIntradaySignals({ snapshot: datasets.snapshot, matrix: matrixOf })
  const sentimentHistory = createSentimentHistory({
    archive,
    series: options.daySeries,
    now: options.now,
    // 没有涨停四池存档的日子，涨停几列由日线推算（#2495）：涨跌停价用规则表（rulesFor）与取整（limitPrices），同下单与图上画的是一套。
    limitStats: async (date) => {
      try {
        const matrix = await matrixOf()
        const end = endIndex(matrix, date)
        return end === null ? null : await limitStatsOf(matrix, end)
      } catch {
        return null
      }
    },
    newHigh: async (date) => {
      try {
        const matrix = await matrixOf()
        const end = endIndex(matrix, date)
        return end === null ? null : (await newHighOf(matrix, end)).count
      } catch {
        return null
      }
    },
    emotion: async (date) => {
      try {
        const matrix = await matrixOf()
        const end = endIndex(matrix, date)
        return end === null ? null : await emotionOf(matrix, end)
      } catch {
        return null
      }
    },
  })
  // 每日数据汇总（#2681）：情绪走势的行加百日新低、三大指数、温度、题材。指数与温度读日序列存档里那天存的表；终点是今天而还没存上时，问一次当天的（只认描述的就是那天的表）。
  // 只给当前行情的表（人气榜、板块成分）：问往日就写原因，不拿现在的顶（有存档的由 day-series.ts 先接走）。
  const refusePast = (date: string | undefined, what: string) => {
    if (date !== undefined && date < tradeDate(undefined, (options.now ?? Date.now)()))
      throw new WireError('source_error', `${date} 的${what}没有存档（上游只给当前的）`, {
        code: 'source_unsupported',
        text: `${date} 的${what}没有存档`,
      })
  }
  const sameDay = (table: DatasetTable, date: string) => beijingDate(table.asOf) === date
  const isToday = (date: string) => beijingDate((options.now ?? Date.now)()) === date
  const indexHistory = createIndexHistory({
    now: options.now ?? Date.now,
    bars: async (symbol, end) =>
      (
        await bars.getBarsFrom({
          symbol,
          interval: 'D',
          end,
          limit: INDEX_HISTORY_BARS,
          signal: new AbortController().signal,
        })
      ).bars,
  })
  const abnormalEdge = createAbnormalEdge({
    matrixAt,
    indexChanges: async (symbol) => {
      const ref = parseRef(symbol)!
      // 北证 50 的日 K：K 线路由只给北交所用东方财富；这里先问腾讯的同一个指数（跟新浪 60 个交易日收盘逐日核过），不行再走东财。
      const fromTencent =
        ref.venue === 'BJSE'
          ? await tencent
              .daily(ref, 'day', { from: '', to: '', count: ABNORMAL_INDEX_BARS }, new AbortController().signal)
              .catch(() => null)
          : null
      const daily =
        fromTencent ??
        (
          await bars.getBarsFrom({
            symbol,
            interval: 'D',
            end: (options.now ?? Date.now)(),
            limit: ABNORMAL_INDEX_BARS,
            signal: new AbortController().signal,
          })
        ).bars
      return new Map(
        daily
          .slice(1)
          .map((bar, i) => [new Date(bar.time).toISOString().slice(0, 10), bar.close / daily[i]!.close - 1]),
      )
    },
    now: options.now,
    log: options.log,
  })
  const dailyDigest = createDailyDigest({
    history: (days, end) => sentimentHistory.query(days, end),
    newLow: async (date) => {
      const matrix = await matrixOf()
      const end = endIndex(matrix, date)
      return end === null ? null : newLowCount(matrix, end)
    },
    indices: async (date) => {
      const stored = await options.daySeries?.get(date, 'cn.indices')
      if (stored) return stored.table.rows
      // 没存过的往日：涨跌幅从指数日 K 算（三大指数各取一次，几十天共用）。
      if (!isToday(date)) return indexHistory.changes(date)
      const live = await datasets.query(CN_INDICES.id, {})
      return sameDay(live, date) ? live.rows : null
    },
    emotion: async (date) => {
      const stored = await options.daySeries?.get(date, 'cn.sentiment')
      const table = stored?.table ?? (isToday(date) ? await pools.derived('cn.sentiment', date) : null)
      if (!table || !sameDay(table, date)) return null
      const score = table.rows[0]?.emotionScore
      return typeof score === 'number' && Number.isFinite(score) ? score : null
    },
    themes: async (date) => (await reasons.themes(date)).rows,
    storedThemes: async (date) => {
      const stored = await archive.read(date, CN_LIMIT_UP_REASONS.id)
      return stored ? cnThemeRows(stored.rows) : null
    },
    // 上游约留 30 个自然日（daily.ts 的 KEEP_DAYS，出处 #447 调研笔记第 3 节）：同 daily.ts 的补齐窗口，往前数 KEEP_DAYS 个自然日（含今天）。
    inUpstream: (date) =>
      Date.parse(`${date}T00:00:00Z`) >
      Date.parse(`${beijingDate((options.now ?? Date.now)())}T00:00:00Z`) - UPSTREAM_KEEP_DAYS * 86_400_000,
  })
  const regime = createRegime({ archive, series: options.daySeries, now: options.now })
  const earnings = createEarnings({ archive, series: options.daySeries, now: options.now })
  const shortTerm = createShortTerm({ archive, matrix: matrixOf, run: heavy.run, now: options.now })
  // 大盘指标与趋势强度（#2654）：当天读快照，往日读快照存档或日线存档。
  const marketTrend = createMarketTrend({
    snapshot: () => datasets.query(CN_SNAPSHOT.id, {}),
    series: options.daySeries,
    matrix: matrixOf,
    now: options.now,
  })
  const members = createBoardMembers(sinaProvider, {
    url: endpoints.sinaMembers,
    now: options.now,
    boards: async () =>
      (
        await Promise.all(
          (['industry', 'concept'] as const).map(async (type) =>
            (await flows.fundFlow(type)).rows.map((row) => ({ code: String(row.code), name: String(row.name), type })),
          ),
        )
      ).flat(),
    limitUpSymbols: async () =>
      new Set((await pools.query('cn.limitUp', undefined)).rows.map((row) => String(row.symbol))),
  })
  const conceptBoards = async () =>
    (await flows.fundFlow('concept')).rows.map((row) => ({
      code: String(row.code),
      name: String(row.name),
      changePercent: typeof row.changePercent === 'number' ? row.changePercent : null,
    }))
  // 每分钟的涨跌榜从板块盘中快照现排（board-ranks.ts）：板块异动聚合用「这一天进过榜的板块」的并集，不用收盘那一刻的榜。没给快照存取的运行方式只按此刻的榜。
  const boardIntraday = options.boardIntraday
  const boardChanges = createBoardChanges({
    now: options.now,
    changes: () => changes.query(undefined),
    boards: conceptBoards,
    members: (code, how) => members.members(code, how),
    ...(boardIntraday ? { ranks: boardRanksOf((date, type) => boardIntraday.load(date, type)) } : {}),
    rosters: options.daySeries,
    log: options.log,
  })
  const info = ashareInfo()
  // 上游的限频按 IP 算，整个连接器共用一套请求口；没有回放能力，数据源对象不依赖传进来的时钟。
  // 历史日线（不复权）过完就不变，走块缓存，翻回去看同一段不再问上游（#462「缓存」）。周、月线的块长对不上一天，缓存本来也不收。
  // 分钟线（#3031）也走块缓存，但每一块要过交易时段模板的检查（市场包 cn-minute-day.ts）：已收盘、每个交易日的柱数与模板对上才存，
  // 盘中的、上游残缺的、停牌没有柱的不存并记原因（history-cache.ts 的 accept），所以看过的完整交易日能离线翻回，残缺的不会被永久存下。
  // 分钟线的块是 UTC 的一天（60 分钟是 7 天）：北京的交易时段 09:30–15:00 整个落在同一个 UTC 日里。
  const feed = { getBars: bars.getBars, subscribeBars: bars.subscribeBars }
  const cached = options.historyCache ? withHistoryCache(feed, options.historyCache, ASHARE_SOURCE_ID) : null
  const wall = options.now ?? Date.now
  const minuteAccept: HistoryChunkAccept = (id, rows) => {
    const minutes = cnMinutePeriodOf(id.interval)
    if (minutes === null) return null
    const verdict = checkMinuteRange(id.start, id.end, minutes, rows, wall())
    return verdict.ok ? null : verdict.reason
  }
  const cachedMinutes = options.historyCache
    ? withHistoryCache(feed, options.historyCache, ASHARE_SOURCE_ID, { accept: minuteAccept })
    : null
  const plain = {
    ...feed,
    getBars: (request: BarsRequest) => {
      if (cached && request.interval === 'D') return cached.getBars(request)
      const period = periodOf(request.interval)
      if (!cachedMinutes || period?.kind !== 'minute') return feed.getBars(request)
      // 给了 end 没给 start（图表往回翻页）：补一个起点，让缓存按天读已存的（minute-history.ts 的 minuteLookbackStart）。
      const start =
        request.start ??
        (request.end === undefined ? undefined : minuteLookbackStart(period, request.end, request.limit))
      return cachedMinutes.getBars(start === undefined ? request : { ...request, start })
    },
  }
  // 市场环境走势（照 tick-stock-panel 的市场环境页）：读数由全市场日线算，趋势子分要的上证指数涨幅取指数日线（走上面的块缓存）。
  const regimeHistory = createRegimeHistory({
    matrix: matrixOf,
    day: regimeDayOf,
    now: options.now,
    indexChanges: async () => {
      const bars = await plain.getBars({
        symbol: SSE_COMPOSITE,
        interval: 'D',
        limit: KEEP_DAYS + 5,
        signal: AbortSignal.timeout(INDEX_TIMEOUT_MS),
      })
      return indexChangesOf(bars)
    },
  })
  // 复权由组合层（router.ts）包在最外面：这里只给不复权的 K 线与因子，里面的取数、块缓存只看到不复权的请求；周、月线的复权从复权好的日线合（adjust.ts），日线照样走缓存。
  const provider: AshareProvider = {
    id: ASHARE_SOURCE_ID,
    name: info.name,
    provides: ['directory', 'bars.daily', 'bars.minute', 'quotes', 'adjustFactors', 'depth5', 'financials'],
    // 每项能力实际问的是哪家（设置页写在「A 股公开数据」后面）：照下面 open 里各项接的请求口写，改了接法要一起改。

    upstream: {
      directory: /*i18n*/ { id: 'service.ashare.upstream.tdx', message: '通达信盘后包' },
      'bars.daily': /*i18n*/ { id: 'service.ashare.upstream.bars', message: '腾讯，备用新浪、东方财富' },
      'bars.minute': /*i18n*/ { id: 'service.ashare.upstream.bars', message: '腾讯，备用新浪、东方财富' },
      quotes: /*i18n*/ { id: 'service.ashare.upstream.quotes', message: '腾讯，备用新浪' },
      adjustFactors: /*i18n*/ { id: 'service.ashare.upstream.sina', message: '新浪' },
      depth5: /*i18n*/ { id: 'service.ashare.upstream.quotes', message: '腾讯，备用新浪' },
      financials: /*i18n*/ { id: 'service.ashare.upstream.eastmoneyF10', message: '东方财富 F10' },
    },
    // 每项背后几家上游自动换（quote-sources.ts、bars.ts）：现在用的是哪家。
    using: (capability) => {
      const choice =
        capability === 'quotes' || capability === 'depth5'
          ? quoteSources.using()
          : capability === 'bars.daily' || capability === 'bars.minute'
            ? bars.using()
            : null
      const name = choice?.source ? UPSTREAM_NAMES[choice.source] : undefined
      return choice && name ? { name, choice } : null
    },
    exchangeTimed: true,
    // 「重新检测」（#2784）显示的限频：由上面各请求口的最小间隔推出（rpmOfGap）。K 线沪深先走腾讯（失败才用东方财富补，bars.ts），
    // 行情一次最多 QUOTE_BATCH 只（tencent.ts），复权因子走新浪，品种目录走通达信盘后包。
    limits: {
      directory: { rpm: rpmOfGap(TDX_GAP_MS), batch: null },
      'bars.daily': { rpm: rpmOfGap(TENCENT_GAP_MS), batch: null },
      'bars.minute': { rpm: rpmOfGap(TENCENT_GAP_MS), batch: null },
      quotes: { rpm: rpmOfGap(TENCENT_GAP_MS), batch: QUOTE_BATCH },
      adjustFactors: { rpm: rpmOfGap(SINA_GAP_MS), batch: null },
      financials: { rpm: rpmOfGap(EASTMONEY_GAP_MS), batch: null },
    },
    probes: [
      {
        id: CN_DRAGON_TIGER.id,
        label: /*i18n*/ { id: 'service.ashare.probe.dragonTiger', message: '龙虎榜' },
        limits: { rpm: rpmOfGap(EASTMONEY_GAP_MS), batch: null },
        run: async (signal) => {
          const table = await withReason(() => dragonTiger.query(undefined, signal))
          return /*i18n*/ {
            id: 'service.ashare.probe.detail.rows',
            message: '{count} 行',
            values: { count: table.rows.length },
          }
        },
      },
    ],
    open: () => ({
      feed: { ...plain, subscribeDepth: depth.subscribe },
      depthBatch: depth.batch,
      directory: async () => {
        const day = await packages.latest()
        const directory = await heavy.steps(() => directoryOfSteps(day.rows))
        try {
          for (const { symbol, name } of await events.listingsSince(day.date)) {
            if (directory.quotes.has(symbol)) continue
            const parsed = parseRef(symbol)
            const instrument = parsed && toInstrument(parsed, name)
            if (instrument) directory.instruments.push(instrument)
          }
        } catch (error) {
          // 上市日补查失败不影响已有股票、ETF 与指数；失败结果不缓存。
          options.log?.('A 股新上市品种增补失败', error)
        }
        return directory
      },
      subscribeQuotes: quotes.subscribe,
      orderQuotes: quotes.subscribeTicks,
      watchQuotes: quotes.subscribeEvery,
      factors: async (symbol, signal) =>
        (await factors.query({ symbol }, signal)).rows.map((row) => ({
          time: Number(row.date),
          factor: Number(row.factor),
        })),
      financials: (params) => withReason(() => financials.query(params)),
    }),
  }
  const query: AshareBuiltin['query'] = async (
    dataset: string,
    params: Record<string, unknown>,
    signal: AbortSignal,
  ) => {
    if (isMarketDataset(dataset)) return datasets.query(dataset, params)
    if (dataset === CN_INTRADAY_SIGNALS.id || dataset === CN_SPEED.id) {
      if (!CN_SPEED.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
      return dataset === CN_SPEED.id ? datasets.speed() : intradaySignals.query()
    }
    if (minuteSignals.handles(dataset)) return withReason(() => minuteSignals.query(dataset, params, signal))
    if (dataset === CN_ADJUST_FACTORS.id) return factors.query(params)
    if (dataset === CN_CHANGES.id) {
      const parsed = CN_CHANGES.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => changes.query(parsed.data.types))
    }
    if (dataset === CN_BOARD_CHANGES.id) {
      const parsed = CN_BOARD_CHANGES.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => boardChanges.query())
    }
    if (dataset === CN_BOARDS.id) {
      const parsed = CN_BOARDS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => boards.boards(parsed.data.type))
    }
    if (dataset === CN_THEME_MEMBERS.id) {
      const parsed = CN_THEME_MEMBERS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => boards.members(parsed.data.board ?? '', parsed.data.date))
    }
    if (dataset === CN_BOARD_RANK_ROTATION.id) {
      const parsed = CN_BOARD_RANK_ROTATION.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => boardDays.query(parsed.data))
    }
    if (dataset === CN_FUND_FLOW.id) {
      const parsed = CN_FUND_FLOW.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => flows.fundFlow(parsed.data.type))
    }
    if (dataset === CN_STOCK_FLOW.id) {
      const parsed = CN_STOCK_FLOW.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => flows.stockFlow(parsed.data.side ?? 'inflow'))
    }
    if (dataset === CN_HOT_STOCKS.id) {
      const parsed = CN_HOT_STOCKS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因里的表名，同本文件其它错误信息
      refusePast(parsed.data.date, '人气榜')
      return withReason(() => hot.hotStocks(parsed.data.list))
    }
    if (dataset === CN_INTRADAY.id) {
      const parsed = CN_INTRADAY.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => intraday.query(parsed.data.symbol, parsed.data.date))
    }
    if (dataset === CN_DAILY_BARS.id) {
      const parsed = CN_DAILY_BARS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => dailyBars.query(parsed.data))
    }
    if (dataset === CN_TURNOVER_PROJECTION.id) {
      const parsed = CN_TURNOVER_PROJECTION.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => intraday.projection((parsed.data as { date?: string }).date))
    }
    if (dataset === CN_OVERSEAS.id || dataset === CN_GLOBAL_INDICES.id || dataset === CN_FUTURES.id) {
      const definition = [CN_OVERSEAS, CN_GLOBAL_INDICES, CN_FUTURES].find((item) => item.id === dataset)!
      if (!definition.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
      return withReason(() =>
        dataset === CN_OVERSEAS.id
          ? globalQuotes.overseas()
          : dataset === CN_GLOBAL_INDICES.id
            ? globalQuotes.globalIndices()
            : globalQuotes.futures(),
      )
    }
    if (dataset === CN_FUTURES_OI.id) {
      const parsed = CN_FUTURES_OI.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => cffex.query(parsed.data.product, parsed.data.date))
    }
    if (dataset === CN_ANNOUNCEMENTS.id) {
      const parsed = CN_ANNOUNCEMENTS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => cninfo.query(parsed.data.kind, parsed.data.date))
    }
    if (dataset === CN_EVENTS.id) {
      const parsed = CN_EVENTS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => events.query(parsed.data.date))
    }
    if (dataset === CN_AUCTION.id) {
      const parsed = CN_AUCTION.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => auction.query(parsed.data.date))
    }
    if (dataset === CN_AUCTION_QUEUE.id) {
      const parsed = CN_AUCTION_QUEUE.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => auctionQueue.query(parsed.data.date))
    }
    if (dataset === CN_NEAR_LIMIT.id) {
      const parsed = CN_NEAR_LIMIT.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => nearLimit.query(parsed.data.date))
    }
    if (dataset === CN_ABNORMAL_EDGE.id) {
      const parsed = CN_ABNORMAL_EDGE.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return abnormalEdge.query(parsed.data.date)
    }
    if (dataset === CN_AUCTION_RECAP.id) {
      const parsed = CN_AUCTION_RECAP.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => auction.recap(parsed.data.date))
    }
    if (dataset === CN_AUCTION_BASE.id) {
      const parsed = CN_AUCTION_BASE.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const now = (options.now ?? Date.now)()
      const date = auctionBaseDate(parsed.data.date, now)
      const matrix = await matrixOf()
      return auctionBaseTable(matrix, await statesOf(matrix), date, now)
    }
    if (dataset === CN_PERIOD_RANK.id) {
      const parsed = CN_PERIOD_RANK.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const { matrix, end } = await matrixAt(parsed.data.date)
      const table = periodRankTable(matrix, end, Number(parsed.data.days), (options.now ?? Date.now)())
      if (table.rows.length === 0)
        throw new WireError(
          'source_error',
          `日线存档里到 ${matrix.calendar[end]} 还凑不齐 ${parsed.data.days} 个交易日，没有区间涨跌`,
          {
            code: 'not_ready',
            text: '日线存档不够',
          },
        )
      return table
    }
    if (dataset === CN_RPS.id) {
      const parsed = CN_RPS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const { matrix, end } = await matrixAt(parsed.data.date)
      // 池回溯要三十几天的全市场排名：先一天一段地算好（rpsDay 自己记着），组表时只读。
      for (let at = Math.max(0, end - CN_RPS_POOL_DAYS); at <= end; at++)
        if (matrix.stored[at]) await heavy.run(() => rpsDay(matrix, at))
      const table = rpsTable(matrix, end, (options.now ?? Date.now)(), parsed.data.preset)
      // 最短的窗口都凑不齐，整张表每一格都是空：写原因，同区间涨跌，不回一张全是「—」的表（#2181 独立审）。
      if (table.rows.every((row) => row.rps50 === null && row.rps120 === null && row.rps250 === null))
        throw new WireError(
          'source_error',
          `日线存档里到 ${matrix.calendar[end]} 还凑不齐 ${RPS_WINDOWS[0]} 个交易日，算不了 RPS`,
          {
            code: 'not_ready',
            text: '日线存档不够',
          },
        )
      return table
    }
    if (isBullDataset(dataset)) return bullHistory.query(dataset, params)
    if (dataset === CN_NEW_HIGH.id) {
      const parsed = CN_NEW_HIGH.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const { matrix, end } = await matrixAt(parsed.data.date)
      const { count, judged } = await newHighOf(matrix, end)
      if (count === null)
        throw new WireError(
          'source_error',
          `日线存档里到 ${matrix.calendar[end]} 还凑不齐 100 个交易日，判不了百日新高`,
          {
            code: 'not_ready',
            text: '日线存档不够',
          },
        )
      return newHighTable(matrix, end, (options.now ?? Date.now)(), judged)
    }
    if (dataset === CN_FORMULA_HITS.id || dataset === CN_FORMULA_COUNTS.id) {
      const parsed = cnFormulaParamsSchema.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const { matrix, end } = await matrixAt(parsed.data.date)
      const tables = await formulaTables(matrix, end, parsed.data.scope ?? 'filtered', parsed.data.settings ?? '')
      // 一只票都判不了（存档到这一天还不够最短的公式要的根数）：写原因，不回一张全是 0 的表。
      if (tables.counts.every((row) => row.judged === 0))
        throw new WireError(
          'source_error',
          `日线存档里到 ${matrix.calendar[end]} 还不够算选股公式（最少要几个交易日的连续日线）`,
          {
            code: 'not_ready',
            text: '日线存档不够',
          },
        )
      return {
        dataset,
        asOf: closeOf(matrix.calendar[end]),
        availableAt: (options.now ?? Date.now)(),
        source: { provider: 'tdx', fallback: false },
        rows: dataset === CN_FORMULA_HITS.id ? tables.hits : tables.counts,
      }
    }
    if (dataset === CN_BOARD_MEMBERS.id) {
      const parsed = CN_BOARD_MEMBERS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因里的表名，同本文件其它错误信息
      refusePast(parsed.data.date, '板块成分')
      return withReason(() => members.members(parsed.data.board))
    }
    if (dataset === CN_EMOTION_STOCKS.id) {
      const parsed = CN_EMOTION_STOCKS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      // PIT：不越过最近一个已收盘的交易日（盘中存档里有了今天的包也不给，同情绪走势）；不写日期是那一天。
      const now = (options.now ?? Date.now)()
      const settled = settledDay(now)
      const date = parsed.data.date ?? settled
      if (date > settled)
        throw new WireError('source_error', `${date} 还没收盘，情绪曲线的明细要等收盘后的日线`, {
          code: 'not_ready',
          text: `${date} 还没收盘`,
        })
      const { matrix, end } = await matrixAt(date)
      return emotionStocksTable((await emotionOf(matrix, end))!, matrix, end, now)
    }
    if (dataset === CN_REGIME_HISTORY.id) {
      const parsed = CN_REGIME_HISTORY.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return regimeHistory.query(parsed.data.days, parsed.data.date)
    }
    if (dataset === CN_SENTIMENT_HISTORY.id) {
      const parsed = CN_SENTIMENT_HISTORY.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return sentimentHistory.query(parsed.data.days, parsed.data.date)
    }
    if (isCycleDataset(dataset)) return cycles.query(dataset, params)
    if (dataset === CN_REGIME.id) {
      const parsed = CN_REGIME.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return regime.query(parsed.data.days, parsed.data.date)
    }
    if (dataset === CN_EARNINGS.id) {
      const parsed = CN_EARNINGS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return earnings.query(parsed.data.days, parsed.data.date)
    }
    if (dataset === CN_SHORT_TERM.id) {
      const parsed = CN_SHORT_TERM.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => shortTerm.query(parsed.data.days, parsed.data.date))
    }
    if (dataset === CN_MARKET_STATS.id) {
      const parsed = CN_MARKET_STATS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return withReason(() => marketTrend.stats(parsed.data.date))
    }
    if (dataset === CN_MARKET_TREND.id) {
      const parsed = CN_MARKET_TREND.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return marketTrend.trend(parsed.data.days, parsed.data.date)
    }
    if (dataset === CN_FINANCIALS.id) return withReason(() => financials.query(params))
    if (dataset === CN_DAILY_DIGEST.id) {
      const parsed = CN_DAILY_DIGEST.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return dailyDigest.query(parsed.data.days, parsed.data.date)
    }
    if (dataset === CN_CLOSE_COMPARE.id) {
      const parsed = CN_CLOSE_COMPARE.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      return dailyDigest.compare(parsed.data.date)
    }
    if (dataset === CN_KEY_NEWS.id) {
      if (!CN_KEY_NEWS.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
      return withReason(() => keyNews.query())
    }
    if (dataset === CN_NEWS.id) {
      if (!CN_NEWS.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
      return withReason(() => news.query())
    }
    const definition = [
      ...CN_POOLS,
      ...CN_DERIVED,
      CN_LIMIT_UP_REASONS,
      CN_THEMES,
      CN_THEME_MATRIX,
      CN_BREADTH,
      ...CN_DRAGON_TIGER_DATASETS,
    ].find((item) => item.id === dataset)
    if (!definition) throw new WireError('not_found', `A 股公开数据没有数据集 ${dataset}`)
    const parsed = definition.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
    const { date } = parsed.data as { date?: string }
    if (dataset === CN_DRAGON_TIGER.id) return withReason(() => dragonTiger.query(date, signal))
    if (dataset === CN_DRAGON_TIGER_DAY.id) return withReason(() => dragonTiger.day(date, signal))
    if (dataset === CN_DRAGON_TIGER_STOCKS.id) return withReason(() => dragonTiger.stocks(date, signal))
    if (dataset === CN_DRAGON_TIGER_SEATS.id)
      return withReason(() => dragonTiger.seats(date, (parsed.data as { symbol: string }).symbol, signal))
    if (dataset === CN_DRAGON_TIGER_SEAT_TRADES.id)
      return withReason(() => dragonTiger.seatTrades(date, (parsed.data as { seat?: string }).seat, signal))
    if (dataset === CN_LIMIT_UP_REASONS.id) return withReason(() => reasons.query(date, signal))
    if (dataset === CN_THEMES.id) return withReason(() => reasons.themes(date, signal))
    if (dataset === CN_THEME_MATRIX.id) return withReason(() => reasons.themeMatrix(date, signal))
    if (dataset === CN_BREADTH.id) return withReason(() => breadth.breadth(date))
    if (isDerivedId(dataset)) return withReason(() => pools.derived(dataset, date))
    if (isPoolId(dataset)) return withReason(() => pools.query(dataset, date))
    throw new WireError('not_found', `A 股公开数据没有数据集 ${dataset}`)
  }
  // 各请求口经它取哪些数据集（#3002）：按取一次表实际会排进哪些口登记，连同这张表要先取的别的表、以及取不到时改走的口
  // （routing.test.ts 逐个数据集对假上游核对）。K 线沪深先走腾讯、北交所与腾讯失败时用东方财富 push2（bars.ts），用到 K 线的表两个口都记。
  // 只读本机日线存档的表（区间涨跌、RPS 等）不记：存档由后台回补，取表时不问上游。名字就是请求口的 name（失败原因里也是它）。
  // 只列数据集与 K 线 schema，不列目录、行情、五档这些能力（它们不是「数据」面板里的行）。
  const viaBars = [
    ...ASHARE_BAR_SCHEMAS,
    CN_INDICES.id,
    CN_ADJUST_FACTORS.id,
    CN_MINUTE_FEATURES.id,
    CN_MINUTE_REPLAY.id,
    CN_ABNORMAL_EDGE.id,
    CN_DAILY_BARS.id,
    // 市场环境走势由日线存档回算，只有上证指数的日线走 K 线。
    CN_REGIME_HISTORY.id,
  ]
  // 每日汇总与收盘对比从情绪走势、指数、温度、题材现拼；竞价榜与对照要昨日涨停池、题材与当天的全市场行情。
  const digests = [CN_DAILY_DIGEST.id, CN_CLOSE_COMPARE.id]
  const auctions = [CN_AUCTION.id, CN_AUCTION_RECAP.id]
  /* oxlint-disable katana-i18n/no-cjk-literal -- 请求口的名字（同上面各口的 name，拼进失败原因与面板的上游名），不进界面的翻译 */
  const uses: [Provider, string, readonly string[]][] = [
    [
      tencentProvider,
      '腾讯行情',
      [
        ...viaBars,
        ...digests,
        ...auctions,
        CN_SNAPSHOT.id,
        CN_MARKET_STATS.id,
        CN_INTRADAY.id,
        CN_TURNOVER_PROJECTION.id,
        CN_INTRADAY_SIGNALS.id,
        CN_SPEED.id,
        CN_NEAR_LIMIT.id,
        ...CN_DERIVED.map((item) => item.id),
      ],
    ],
    [eastmoneyQuote, '东方财富行情（push2）', [...viaBars, ...digests]],
    [sinaKlineProvider, '新浪 K 线', [...viaBars, ...digests]],
    [eastmoneyCounts, '东方财富行情（push2delay）', [CN_BREADTH.id]],
    [
      eastmoneyTopic,
      '东方财富涨停池（push2ex）',
      [
        ...CN_POOLS.map((item) => item.id),
        ...CN_DERIVED.map((item) => item.id),
        ...digests,
        ...auctions,
        CN_CHANGES.id,
        // 板块异动由盘口异动、新浪的板块榜与成分现拼。
        CN_BOARD_CHANGES.id,
        CN_BREADTH.id,
        CN_THEME_MEMBERS.id,
        CN_BOARD_MEMBERS.id,
        CN_DRAGON_TIGER_STOCKS.id,
        CN_NEAR_LIMIT.id,
      ],
    ],
    [eastmoneyData, '东方财富数据中心', [...CN_DRAGON_TIGER_DATASETS.map((item) => item.id), CN_EVENTS.id]],
    [eastmoneyF10, '东方财富 F10', [CN_FINANCIALS.id]],
    [eastmoneyFund, '东方财富基金资料', [CN_ADJUST_FACTORS.id]],
    [
      thsProvider,
      '同花顺',
      [
        ...digests,
        ...auctions,
        CN_LIMIT_UP_REASONS.id,
        CN_THEMES.id,
        CN_THEME_MATRIX.id,
        CN_HOT_STOCKS.id,
        CN_LADDER.id,
        CN_DRAGON_TIGER_STOCKS.id,
      ],
    ],
    [
      tdxProvider,
      '通达信盘后包',
      [
        ...digests,
        ...auctions,
        ...CN_DERIVED.map((item) => item.id),
        CN_SNAPSHOT.id,
        CN_MARKET_STATS.id,
        CN_NEAR_LIMIT.id,
        CN_INTRADAY_SIGNALS.id,
        CN_SPEED.id,
      ],
    ],
    [
      sinaProvider,
      '新浪财经',
      [CN_ADJUST_FACTORS.id, CN_FUND_FLOW.id, CN_STOCK_FLOW.id, CN_BOARD_MEMBERS.id, CN_BOARD_CHANGES.id],
    ],
    [sinaQuoteProvider, '新浪行情', [CN_OVERSEAS.id, CN_GLOBAL_INDICES.id, CN_FUTURES.id]],
    [tencentGlobal, '腾讯行情（外盘）', [CN_OVERSEAS.id, CN_GLOBAL_INDICES.id]],
    [cffexProvider, '中金所', [CN_FUTURES_OI.id]],
    [cninfoProvider, '巨潮资讯', [CN_ANNOUNCEMENTS.id, CN_KEY_NEWS.id]],
    [nearProvider, '腾讯分时', [CN_LADDER.id, CN_NEAR_LIMIT.id]],
    [
      boards.port,
      '腾讯板块排行',
      [...digests, CN_BOARDS.id, CN_THEME_MEMBERS.id, CN_BOARD_RANK_ROTATION.id, CN_SENTIMENT.id],
    ],
    [boardDays.port, '腾讯板块日线', [CN_BOARD_RANK_ROTATION.id]],
    [news.ports[0]!, '金十快讯', [CN_NEWS.id, CN_KEY_NEWS.id]],
    [news.ports[1]!, '财联社电报', [CN_NEWS.id, CN_KEY_NEWS.id]],
    [news.ports[2]!, '东方财富快讯', [CN_NEWS.id, CN_KEY_NEWS.id]],
  ]
  /* oxlint-enable katana-i18n/no-cjk-literal */
  const limiters = uses.map(([meter, upstream, datasets]) => ({
    id: `${ASHARE_SOURCE_ID}:${upstream}`,
    source: ASHARE_SOURCE_ID,
    upstream,
    datasets: [...new Set(datasets)],
    meter,
  }))
  return { provider, query, dailyArchive: createDailyArchive(matrixOf), limiters, dayBars, references }
}

/**
 * A 股数据源：内置的 A 股公开数据加能力路由（#1614）。对外一个 ashare，里面按路由把目录、K 线、行情、复权因子、五档转给选定的数据源；
 * 默认全是内置的，行为同路由出现之前。路由的控制在 .routing（设置页的 HTTP 接口用）。
 */
/** 备用的排在接进来的那些后面（自动选用按清单顺序）。 */
function withLast(set: AshareProviderSet | undefined, last: AshareProvider): AshareProviderSet {
  return {
    list: () => [...(set?.list() ?? []), last],
    watch: (listener) => set?.watch(listener) ?? (() => {}),
  }
}

export function ashareAdapter(options: AshareOptions = {}): AshareRouter & { history: Pick<DayBars, 'status'> } {
  // 全市场日线只开一份：后台回补往里写，「本机日线」这个备用来源从里面读。
  const dayStore =
    options.dayStore ??
    createDayBarsStore({ dataDir: options.dataDir, writer: options.writer, now: options.now, log: options.log })
  const localDays = createLocalDays({ store: dayStore, now: options.now, log: options.log })
  const { provider, query, dailyArchive, limiters, dayBars, references } = ashareBuiltin({ ...options, dayStore })
  const url = options.tdxcliUrl?.trim()
  const live = url ? createTdxcli(url, options) : null
  const defaults = live ? { directory: live.id, quotes: live.id, depth5: live.id } : undefined
  const router = createAshareRouter({
    references,
    limiters,
    base: ashareInfo(),
    builtin: provider,
    query,
    dailyArchive,
    providers: withLast(live ? ashareProviderSet([live], options.providers) : options.providers, localDays),
    defaults,
    store: options.routing ?? createRoutingStore({ dataDir: options.dataDir, log: options.log, defaults }),
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.log ? { log: options.log } : {}),
  })
  return Object.assign(router, { history: dayBars })
}
