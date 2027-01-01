// SPDX-License-Identifier: AGPL-3.0-only
// 模拟市场作为服务里的数据源（#324）：第一个适配器，也是现在唯一一个。只在开发 / 测试入口里装配（依赖规则 no-sim-in-product），
// 正式入口（child.ts、index.ts）的依赖图里没有它，打出来的 service.cjs 里搜不到模拟品种。
// 周期合成（withResample）从前端搬到这里：模拟市场能算任意周期的桶，所以声明全都原生（intervals: 'all'），包装透传、行为不变。
// 复权（#460）：照真实数据源的做法，在服务里由不复权价加复权因子按比例算（withAdjustment），因子是模拟的除权事件算出来的。
// 数据集（#441）：一张确定性的模拟「涨跌排行」（sim.movers，@katanaview/market/sim 的 dataset.ts），分析层与浏览器测试拿它当夹具；是模拟，不是真实数据。
// 模拟 A 股的涨停四池（#627，cn-pools.ts）、板块行情与涨跌分布（#629，cn-boards.ts）、盘口异动（#630，cn-changes.ts）和龙虎榜（#628，cn-dragon-tiger.ts）和真实源同编号，A 股看板与浏览器测试用。

import { withAdjustment } from '@katanaview/market/adjust'
import { withResample } from '@katanaview/market/resample-feed'
import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { textOf, type Text } from '@katanaview/market/wire/message'
import {
  CAPABILITY_IDS,
  hasCapability,
  WireError,
  type ReasonCode,
  type SourceInfo,
} from '@katanaview/market/wire/protocol'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import {
  createSimFeed,
  isSimCnChanges,
  isSimCnBoards,
  isSimCnDragonTiger,
  isSimCnHistory,
  isSimCnReview,
  isSimCnAttention,
  isSimCnIntraday,
  isSimCnPremarket,
  isSimCnPool,
  isSimCnSnapshot,
  isSimCnSignals,
  loadSimDirectory,
  querySimCnChanges,
  querySimCnBoards,
  querySimCnDragonTiger,
  querySimCnHistory,
  querySimCnReview,
  querySimCnAttention,
  querySimCnIntraday,
  querySimCnPremarket,
  querySimCnPool,
  querySimCnSnapshot,
  querySimCnSignals,
  querySimDataset,
  SIM_EPOCH,
  SIM_INSTRUMENTS,
  SIM_VENUES,
  simCnChangesSpecs,
  simCnBoardSpecs,
  simCnDragonTigerSpecs,
  simCnHistorySpecs,
  simCnReviewSpecs,
  simCnAttentionSpecs,
  simCnIntradaySpecs,
  simCnPremarketSpecs,
  simFactors,
  simCnPoolSpecs,
  simCnSnapshotSpecs,
  simCnSignalSpecs,
  simDatasetSpecs,
  subscribeSimQuotes,
} from '@katanaview/market/sim'
import { isSimCnBoardIntraday, querySimCnBoardIntraday, simCnBoardIntradaySpecs } from '@katanaview/market/sim'
import { isSimCnNearLimit, querySimCnNearLimit, simCnNearLimitSpecs } from '@katanaview/market/sim'
import { isSimCnAdjustFactors, querySimCnAdjustFactors, simCnAdjustFactorSpecs } from '@katanaview/market/sim'
import { isSimCnFormula, querySimCnFormula, simCnFormulaSpecs } from '@katanaview/market/sim'
import { isSimCnFinancials, querySimCnFinancials, simCnFinancialsSpecs } from '@katanaview/market/sim'
import { isSimCnMarketStats, querySimCnMarketStats, simCnMarketStatsSpecs } from '@katanaview/market/sim'
import { isSimCnCycle, querySimCnCycle, simCnCycleSpecs } from './sim-ashare-cycle.ts'
import { isSimCnDigest, querySimCnDigest, simCnDigestSpecs } from './sim-ashare-digest.ts'
import { isSimCnKeyNews, querySimCnKeyNews, simCnKeyNewsSpecs } from './sim-ashare-key-news.ts'
import { querySimNews, simNewsSpec } from './sim-news.ts'
import { isSimCnEmotion, querySimCnEmotion, simCnEmotionSpecs, withSimEmotion } from './sim-ashare-emotion.ts'
import { createSimBull, simBullSpecs } from './sim-ashare-bull.ts'
import { isBullDataset } from '../exchanges/ashare/bull-history.ts'
import { hasNativeEngine } from '@katanaview/data-engine'
import { createAshareUniverse, type AshareUniverse } from './sim-ashare-universe.ts'
import { minuteSignalSpecs } from '../exchanges/ashare/minute-signals.ts'
import { SIM_MINUTE_ORIGIN, withSimMinuteSignals } from './sim-ashare-minute.ts'
import { isSimCnTurnover, querySimCnTurnover, simCnTurnoverSpecs } from './sim-ashare-turnover.ts'
import { isSimCnSeals, querySimCnSeals, simCnSealsSpecs } from './sim-ashare-seals.ts'
import { isSimCnEvents, querySimCnEvents, simCnEventsSpecs } from './sim-ashare-events.ts'
import {
  isSimCnAuctionBase,
  querySimCnAuctionBase,
  querySimCnAuctionScored,
  simCnAuctionBaseSpecs,
} from '@katanaview/market/sim'
import { ASHARE_VENUES } from '../exchanges/ashare/symbols.ts'
import { ashareProviderSet, type AshareProvider, type AshareProviderSet } from '../exchanges/ashare/routing.ts'
import { createHeavyQueue } from '../exchanges/ashare/heavy-queue.ts'
import { withPinyin } from '../pinyin.ts'
import type { SourceAdapter } from '../sources.ts'

// 模拟新闻默认不提供：和用户装的新闻包是同一个数据集，开着会盖掉真新闻。只有演示时设 KATANA_SIM_NEWS=1。
const simNewsOn = () => process.env.KATANA_SIM_NEWS === '1'

export const SIM_SOURCE_ID = 'sim'

/** 数据集取不到的原因（线上的原因码，见 wire/protocol）。 */
export type SimFault = {
  reason: { code: ReasonCode; text: Text } | null
  /** 模拟 A 股的行情时刻停在这里（造旧报价）；不写照时钟走。 */
  quoteTime?: number | null
}

/** 只给 K 线的数据源缺的这几项（逐笔、盘口、盘口历史，和由它们算出来的）；测试车道的 barsOnly 用（#970）。 */
const BARS_ONLY_MISSING = [
  'trades',
  'tradeQuotes',
  'liquidations',
  'orders',
  'depth',
  'depthHistory',
  'volumeAtPrice',
] as const

export function simSourceInfo({ barsOnly = false }: { barsOnly?: boolean } = {}): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  // 复权（#460）：模拟深主板有一次除权除息（@katanaview/market/sim），因子跟着模拟市场走；别的品种因子是空表，复权了也不变。
  for (const id of CAPABILITY_IDS)
    capabilities[id] = id === 'bars' ? { ok: true, intervals: 'all', adjust: true } : { ok: true }
  // 模拟行情没有单独的回放对象：回放时按这一段回放的时钟打开同一个数据源，表也按回放时刻出（池子只出已经发生的行）。
  capabilities.query = { ok: true, replay: true }
  if (barsOnly)
    for (const id of BARS_ONLY_MISSING)
      capabilities[id] = {
        ok: false,
        reason: {
          code: 'source_unsupported',
          text: /*i18n*/ { id: 'service.sim.barsOnly', message: '这个模拟数据源只提供 K 线' },
        },
      }
  // 模拟市场没有账户：不假装有（不画假数据）。
  for (const id of ['account', 'trading'] as const)
    capabilities[id] = {
      ok: false,
      reason: {
        code: 'source_unsupported',
        text: /*i18n*/ { id: 'service.sim.noAccount', message: '模拟行情没有账户' },
      },
    }
  return {
    id: SIM_SOURCE_ID,
    venues: [...SIM_VENUES],
    name: /*i18n*/ { id: 'service.sim.name', message: '模拟行情' },
    scope: /*i18n*/ { id: 'service.sim.scope', message: '开发与测试' },
    note: /*i18n*/ { id: 'service.sim.note', message: '确定性的模拟市场，不是真实行情' },
    firstTime: SIM_EPOCH,
    state: 'ready',
    capabilities,
    datasets: [
      ...simDatasetSpecs(),
      ...(simNewsOn() ? [simNewsSpec] : []),
      ...simCnPoolSpecs(),
      ...simCnBoardSpecs(),
      ...simCnSnapshotSpecs(),
      ...simCnSignalSpecs(),
      ...simCnChangesSpecs(),
      ...simCnDragonTigerSpecs(),
      ...simCnPremarketSpecs(),
      ...simCnHistorySpecs(),
      ...simCnReviewSpecs(),
      ...simCnMarketStatsSpecs(),
      ...simCnCycleSpecs(),
      ...simCnDigestSpecs(),
      ...simCnEmotionSpecs(),
      ...simCnAttentionSpecs(),
      ...simCnKeyNewsSpecs(),
      ...simCnIntradaySpecs(),
      ...simCnBoardIntradaySpecs(),
      ...simCnNearLimitSpecs(),
      ...simCnAdjustFactorSpecs(),
      ...simCnFormulaSpecs(),
      ...simCnFinancialsSpecs(),
      ...simCnTurnoverSpecs(),
      ...simCnSealsSpecs(),
      ...simCnEventsSpecs(),
      ...simBullSpecs(),
      ...simCnAuctionBaseSpecs(),
      ...minuteSignalSpecs(SIM_MINUTE_ORIGIN),
    ],
  }
}

// 复权包在最外面：里面的周期合成只看到不复权的请求。
const resampled = (clock: ServiceClock) =>
  withAdjustment(withResample(createSimFeed(clock), { native: () => 'all' }), {
    factors: async (symbol) => simFactors(symbol),
  })

/** 只留 K 线的两个方法：逐笔、盘口这些可选方法不在对象上，跟前端对「没有就不提供」的约定一致。 */
const barsOnlyFeed = (full: NonNullable<ServedSource['feed']>): NonNullable<ServedSource['feed']> => ({
  getBars: (request) => full.getBars(request),
  subscribeBars: (request, onBar, onStatus, onReset) => full.subscribeBars(request, onBar, onStatus, onReset),
})

/**
 * barsOnly：同一个 sim 数据源，只留 K 线——能力声明如实写缺逐笔与盘口，数据源对象上也没有对应的方法。
 * 只有测试车道开得出来（dev/lanes.ts），用来走「数据源只有 K 线」的流程（J01 第 5 步）。
 */
let shared: AshareUniverse | undefined
/**
 * 开发入口的模拟 A 股：data-engine 的原生模块编出来了就用 Rust 的模拟全市场（唯一的一套，sim-ashare-universe.ts），
 * 没编出来、或设了 KATANA_SIM_ASHARE=fixture，用这个包里写死的几只（单测与浏览器测试车道一直用它）。
 */
export function mainAshareUniverse(env: NodeJS.ProcessEnv = process.env): AshareUniverse | undefined {
  if (env.KATANA_SIM_ASHARE === 'fixture' || !hasNativeEngine()) return undefined
  return (shared ??= createAshareUniverse())
}

/** 模拟全市场的票走它自己的 K 线，别的模拟品种照旧。 */
function routedFeed(
  base: NonNullable<ServedSource['feed']>,
  universe: AshareUniverse,
  clock: ServiceClock,
): NonNullable<ServedSource['feed']> {
  const own = universe.feed(clock)
  return {
    ...base,
    getBars: (request) => (universe.has(request.symbol) ? own.getBars(request) : base.getBars(request)),
    subscribeBars: (request, onBar, onStatus, onReset) =>
      universe.has(request.symbol)
        ? own.subscribeBars(request, onBar, onStatus, onReset)
        : base.subscribeBars(request, onBar, onStatus, onReset),
  }
}

export function simAdapter({
  barsOnly = false,
  fault,
  universe,
}: {
  barsOnly?: boolean
  /** 测试车道让数据集取不到：reason 是 null 时照常取，否则每次 query 都抛这个原因（测「一格坏了留着最后的画面」，决策记录 0037）。 */
  fault?: SimFault
  /** 模拟 A 股用的全市场；不给是写死的几只。 */
  universe?: AshareUniverse
} = {}): SourceAdapter {
  const info = simSourceInfo({ barsOnly })
  const source = universe
  // 历史牛股（sim-ashare-bull.ts）：模拟的日线存档与涨停原因存档，算法同真实源。
  const bull = createSimBull(universe)
  // 模拟全市场有几千只股票：拼音首字母和行情分段让出并缓存静态品种表，不在启动阶段一口气堵住主线程（#3474）。
  const heavy = createHeavyQueue()
  let cachedDirectory: Promise<{ instruments: readonly Instrument[]; ownRefs: ReadonlySet<string> }> | null = null
  const loadDirectoryInstruments = (base: readonly Instrument[], target: AshareUniverse) => {
    if (!cachedDirectory) {
      const pending = heavy.steps(function* () {
        const own = target.instruments()
        const ownRefs = new Set(own.map((item) => item.ref))
        const raw = [...base.filter((item) => !ownRefs.has(item.ref)), ...own]
        const instruments: Instrument[] = []
        for (let at = 0; at < raw.length; at++) {
          if (at > 0 && at % 200 === 0) yield
          instruments.push(withPinyin(raw[at]))
        }
        return { instruments, ownRefs }
      })
      cachedDirectory = pending
      pending.catch(() => {
        if (cachedDirectory === pending) cachedDirectory = null
      })
    }
    return cachedDirectory
  }
  return withSimMinuteSignals(fault, {
    info: () => info,
    open: (clock) => ({
      liquidationPrice: 'last',
      feed: (() => {
        const base = barsOnly ? barsOnlyFeed(resampled(clock)) : resampled(clock)
        return universe ? routedFeed(base, universe, clock) : base
      })(),
      directory: async () => {
        // 模拟 A 股的简称也带拼音（和真实的 A 股目录一个生成法），浏览器测试靠它敲拼音首字母。
        const found = loadSimDirectory(clock)
        if (!universe) return { ...found, instruments: found.instruments.map(withPinyin) }
        const { instruments, ownRefs } = await loadDirectoryInstruments(found.instruments, universe)
        const quotes = await heavy.steps(function* () {
          const dayQuotes = universe.dayQuotes(clock.now())
          yield
          const out = new Map<string, Quote24h>()
          for (const [ref, quote] of found.quotes) if (!ownRefs.has(ref)) out.set(ref, quote)
          let at = 0
          for (const [ref, quote] of dayQuotes) {
            if (at > 0 && at % 200 === 0) yield
            at++
            out.set(ref, quote)
          }
          return out
        })
        return { instruments: [...instruments], quotes }
      },
      subscribeQuotes: (refs, push) => {
        // 模拟行情也带时刻：A 股模拟撮合只认带时刻的报价
        const onQuotes: typeof push = (quotes) =>
          push(new Map([...quotes].map(([ref, quote]) => [ref, { quoteTime: clock.now(), ...quote }])))
        if (!universe) return subscribeSimQuotes(refs, onQuotes, clock)
        const own = refs.filter((ref) => universe.has(ref))
        const stopBase = subscribeSimQuotes(
          refs.filter((ref) => !universe.has(ref)),
          onQuotes,
          clock,
        )
        if (!own.length) return stopBase
        const pushOwn = () => {
          const now = clock.now()
          const quotes = new Map<string, Quote24h>()
          for (const ref of own) {
            const quote = universe.quote(ref, now)
            if (quote) quotes.set(ref, fault?.quoteTime ? { ...quote, quoteTime: fault.quoteTime } : quote)
          }
          if (quotes.size) onQuotes(quotes)
        }
        pushOwn()
        const stop = clock.every(3_000, pushOwn)
        return () => {
          stop()
          stopBase()
        }
      },
      query: (dataset, params) => {
        if (fault?.reason) {
          const { code, text } = fault.reason
          throw new WireError('source_error', textOf(text), { code, text })
        }
        if (simNewsOn() && dataset === simNewsSpec.id) return querySimNews(clock.now(), params)
        // 板块盘中轮动（cn-board-intraday.ts）：模拟源直接造每分钟的板块快照，走同一份派生算法。
        if (isSimCnBoardIntraday(dataset)) return querySimCnBoardIntraday(clock, dataset, params)
        // 临近涨停（cn-near-limit.ts）：几条写死的路。
        if (isSimCnNearLimit(dataset)) return querySimCnNearLimit(clock, params)
        if (isSimCnAdjustFactors(dataset)) return querySimCnAdjustFactors(clock, params)
        // 选股公式库（cn-formulas.ts）：模拟日线跑同一份公式。
        if (isSimCnFormula(dataset)) return querySimCnFormula(clock, dataset, params)
        // 财务报表（cn-financials.ts）：只给到服务时钟那天为止已经公告的版本。
        if (isSimCnFinancials(dataset)) return querySimCnFinancials(clock, dataset, params)
        // 大盘指标与趋势强度（market 的 sim/cn-market-stats.ts）：读数用真实源同一个纯函数算。
        if (isSimCnMarketStats(dataset)) return querySimCnMarketStats(clock, dataset, params)
        // 情绪周期阶段、主线、异动边缘（sim-ashare-cycle.ts）：计算与模拟全市场都在 Rust。
        if (isSimCnCycle(dataset)) return querySimCnCycle(clock, dataset, params)
        // 每日数据汇总与今昨对比（sim-ashare-digest.ts）：合成与比较在 Rust。
        if (isSimCnDigest(dataset)) return querySimCnDigest(clock, dataset, params)
        // 重点资讯（sim-ashare-key-news.ts）：模拟快讯与公告，归并在 Rust。
        if (isSimCnKeyNews(dataset)) return querySimCnKeyNews(clock, params, source)
        if (isBullDataset(dataset)) return bull.query(clock, dataset, params)
        // 情绪曲线（sim-ashare-emotion.ts）：大面、大肉、压力高度与明细在 Rust 的模拟全市场上算。
        if (isSimCnEmotion(dataset)) return querySimCnEmotion(clock, params)
        if (dataset === 'cn.sentimentHistory' && hasNativeEngine())
          return querySimCnHistory(clock, dataset, params).then(withSimEmotion)
        // 两市预测成交（sim-ashare-turnover.ts）：模拟分时同一份累计成交额，算法在 Rust。
        if (isSimCnTurnover(dataset)) return querySimCnTurnover(clock, dataset, params)
        // 封板盘口（sim-ashare-seals.ts）：按脚本造五档，判定与记录在 Rust。
        if (isSimCnSeals(dataset)) return querySimCnSeals(clock, params)
        // 盘中异动聚合与 5 分钟涨速：跟真实源同一份纯函数。
        if (isSimCnSignals(dataset)) return querySimCnSignals(clock, dataset, params, source)
        // A 股事件日历（sim-ashare-events.ts）：确定性的事件，归一在 Rust。
        if (isSimCnEvents(dataset)) return querySimCnEvents(clock, dataset, params)
        // 竞价基准与竞价榜（#2762，cn-auction-base.ts）：竞价榜在 cn-premarket.ts 那张后面拼上竞价评分要的一批票，基准跟它对得上。
        if (isSimCnAuctionBase(dataset)) return querySimCnAuctionBase(clock, params)
        if (dataset === 'cn.auction') return querySimCnAuctionScored(clock, params)
        return isSimCnPool(dataset)
          ? querySimCnPool(clock, dataset, params, source)
          : isSimCnChanges(dataset)
            ? querySimCnChanges(clock, dataset, params, source)
            : isSimCnBoards(dataset)
              ? querySimCnBoards(clock, dataset, params, source)
              : isSimCnSnapshot(dataset)
                ? querySimCnSnapshot(clock, params, dataset, source)
                : isSimCnDragonTiger(dataset)
                  ? querySimCnDragonTiger(clock, dataset, params)
                  : isSimCnPremarket(dataset)
                    ? querySimCnPremarket(clock, dataset, params)
                    : isSimCnHistory(dataset)
                      ? querySimCnHistory(clock, dataset, params)
                      : isSimCnReview(dataset)
                        ? querySimCnReview(clock, dataset, params)
                        : isSimCnAttention(dataset)
                          ? querySimCnAttention(clock, dataset, params, source)
                          : isSimCnIntraday(dataset)
                            ? querySimCnIntraday(clock, dataset, params)
                            : querySimDataset(clock, dataset, params)
      },
    }),
  })
}

/** 模拟行情里没有的 A 股报 not_found（没有模拟全市场时，模拟的 A 股只有几只）。 */
function known(ref: string, universe?: AshareUniverse): string {
  if (universe?.has(ref)) return ref
  if (!SIM_INSTRUMENTS.some((item) => item.ref === ref))
    throw new WireError('not_found', `模拟行情里没有 ${ref} 这只 A 股`)
  return ref
}

const isAshareVenue = (venue: string) => (ASHARE_VENUES as readonly string[]).includes(venue)

/**
 * 模拟行情作为 A 股的能力提供方（#1614）：开发 / 测试入口里的 A 股数据源可以把目录、日K、分钟K、实时行情、复权因子（和有盘口时的五档）指到它，
 * 浏览器测试用它认「选了别的源以后图上的价格真的来自那个源」。模拟的 A 股品种用真实场所（XSHG / XSHE / BJSE，决策记录 0047），
 * 品种 id 就是「代码.场所」，和内置的 A 股公开数据同一套写法，所以不用换 ref；目录里只留这几个场所的品种。
 */
export function simAshareProvider(
  universe?: AshareUniverse,
  adapter: SourceAdapter = simAdapter({ universe }),
): AshareProvider {
  const info = adapter.info()
  return {
    id: SIM_SOURCE_ID,
    name: info.name,
    // 「重新检测」（#2784）拿模拟的沪主板 605990 试（贵州茅台不在模拟市场里）；模拟行情在本机算，没有请求口限频。
    sample: '605990.XSHG',
    exchangeTimed: true,
    provides: [
      'directory',
      'bars.daily',
      'bars.minute',
      'quotes',
      'adjustFactors',
      ...(hasCapability(info, 'depth') ? (['depth5'] as const) : []),
      // 财务报表（#3021）：模拟源自己造 cn.financials（cn-financials.ts），浏览器测试用它认「选了模拟行情，财务就来自模拟行情」。
      ...(info.datasets?.some((spec) => spec.id === CN_FINANCIALS.id) ? (['financials'] as const) : []),
    ],
    open: (clock) => {
      const source = adapter.open(clock)
      const feed = source.feed
      return {
        feed: feed && {
          getBars: async (request) => feed.getBars({ ...request, symbol: known(request.symbol, universe) }),
          subscribeBars: (request, onBar, onStatus, onReset) =>
            feed.subscribeBars({ ...request, symbol: known(request.symbol, universe) }, onBar, onStatus, onReset),
          subscribeDepth:
            feed.subscribeDepth &&
            ((request, onDepth, onStatus) =>
              feed.subscribeDepth!({ ...request, symbol: known(request.symbol, universe) }, onDepth, onStatus)),
        },
        directory:
          source.directory &&
          (async () => {
            const found = await source.directory!()
            const own = found.instruments.filter((item) => isAshareVenue(item.venue))
            const refs = new Set(own.map((item) => item.ref))
            return { instruments: own, quotes: new Map([...found.quotes].filter(([ref]) => refs.has(ref))) }
          }),
        subscribeQuotes: source.subscribeQuotes,
        factors: async (symbol) => (universe?.has(symbol) ? [] : simFactors(symbol)),
        financials: async (params, signal) => {
          if (!source.query) throw new WireError('unsupported', 'sim has no query')
          return source.query(CN_FINANCIALS.id, params, signal)
        },
      }
    },
  }
}

/** 开发 / 测试入口里 A 股数据源的额外提供方：模拟行情。 */
export const simAshareProviders = (): AshareProviderSet => ashareProviderSet([simAshareProvider()])
