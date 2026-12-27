// SPDX-License-Identifier: AGPL-3.0-only
// A 股的组合层（#1614）：对外还是一个 ashare 数据源（前端、面板、Agent 不用改），里面按能力路由（routing.ts）把每个请求转给生效源的 provider：
//   directory → 品种目录；bars.daily / bars.minute → 按请求的周期分（日、周、月线 / 1、5、15、30、60 分钟）；quotes → 实时行情；
//   adjustFactors → 前、后复权用的因子（复权由这里统一按比例算，provider 只给不复权价与因子，所以日K 与复权因子可以来自不同的源）；depth5 → 盘口。
// 选定的取不到就报原因（带 provider 给的原因码与说明），不换源；没声明这项能力的 provider 选不上（select 校验），库里留着旧选择而 provider 不在了 / 不提供了，
// 也是报原因。能力声明（info）随路由和 provider 的就绪状态变：声明不了的能力写原因，note 写「日K ← <源名>」（只列和默认不同的）。
// 改了路由只管新开的取数：已经订着的 K 线、行情不会中途换源（重新打开图表生效）。
// 请求时才查路由，不在 open 时定死：一个时钟上的数据源对象建一次，路由怎么变它都不用重建。

import { CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { snapshotQuery } from './datasets.ts'
import { withAdjustment } from '@katanaview/market/adjust'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import { WireError, type Capability, type Reason, type SourceInfo } from '@katanaview/market/wire/protocol'
import { type ServedFeed, type ServedSource } from '@katanaview/market/wire/source'
import type { DailyArchive, ResearchSource } from '../../research/market-data.ts'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import { beijingDate, NATIVE_INTERVALS } from './periods.ts'
import { withTodayReference, type TodayQuote } from './today-reference.ts'
import { createAshareProbe, type AshareProbe } from './probe.ts'
import {
  capabilityOfInterval,
  CAPABILITY_LABELS,
  DAILY_INTERVALS,
  DEFAULT_ROUTE,
  MINUTE_INTERVALS,
  resolveRoute,
  routingMatrix,
  type AshareCapabilityId,
  type AshareProvider,
  type AshareProviderSet,
  type AshareProviderSource,
  type RouteRow,
  type RoutingStore,
  type RoutingChoices,
} from './routing.ts'
import { ASHARE_VENUES } from './symbols.ts'

/** 设置页与 HTTP 接口用的路由控制：读矩阵，选源。 */
export type AshareRouting = {
  matrix(): RouteRow[]
  select(capability: AshareCapabilityId, source: string): Promise<SelectResult>
}

export type SelectResult =
  | { ok: true }
  /** unknown_source 没有这个数据源；not_declared 它没声明这项能力；not_ready 声明了但现在没就绪（reason 写原因）。选回默认源（ashare）不校验，永远选得上。 */
  | { ok: false; error: 'unknown_source' | 'not_declared' }
  | { ok: false; error: 'not_ready'; reason: Reason }

/** probe：设置页的「重新检测」（#2784，probe.ts），对能力路由里的每个源逐数据集真取一次。 */
/**
 * 封板盘口（seal-book.ts）批量取五档的入口：按 depth5 的路由找生效源；生效源取不到或不能批量取时是原因（不换源）。
 * 每次调都重新查路由：用户中途换了五档源，下一轮就跟着换。
 */
export type SealDepth = (
  clock: ServiceClock,
) =>
  | { ok: true; batch: NonNullable<AshareProviderSource['depthBatch']> }
  | { ok: false; reason: Reason; unsupported: boolean }

export type AshareRouter = SourceAdapter & { routing: AshareRouting; probe: AshareProbe; sealDepth: SealDepth }

export type RouterOptions = {
  /** 不带路由的能力声明（ashareInfo()）：数据集、目录与行情之外的缺项原样用它。 */
  base: SourceInfo
  /** 内置的 A 股公开数据：永远在候选里，默认路由指向它。 */
  builtin: AshareProvider
  /** 内置的数据集入口，只有声明了全市场快照的报价源覆盖 cn.snapshot。 */
  query: NonNullable<ServedSource['query']>
  /** 全市场日线存档的读口：挂在数据源对象上给脚本扫描用（research/market-data.ts），不进线上协议；跟日K 的路由无关，读的就是本机存档。 */
  dailyArchive?: DailyArchive
  /** 内置之外的 provider（开发入口的模拟行情、本地通达信目录、按配置接的行情源）。 */
  providers?: AshareProviderSet
  store: RoutingStore
  defaults?: RoutingChoices
  /** 检测用的时钟（取数方法在它上面开）；不给是墙钟。 */
  clock?: ServiceClock
  /** 检测记录存在这里的 ashare/probe.json；不给只在内存里。 */
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}

const wallClock: ServiceClock = {
  now: () => Date.now(),
  every(ms, tick) {
    const timer = setInterval(tick, ms)
    return () => clearInterval(timer)
  },
}

/** 一条路由的原因拼成能力声明的错误：原因码与说明原样给前端。 */
const failure = (problem: Reason) => new WireError('source_error', textOf(problem.text), problem)

/** 能力声明里的「缺」：bars 不能写 source_unsupported（那会被当成「只提供表格的数据源」，servesBars），换成没配好。 */
const barsReason = (problem: Reason): Reason =>
  problem.code === 'source_unsupported' ? { code: 'not_configured', text: problem.text } : problem

function withRoutes(head: Text, tail: Text): Message {
  return /*i18n*/ { id: 'service.ashare.note.join', message: '{head}；{tail}', values: { head, tail } }
}
function andThen(head: Text, tail: Text): Message {
  return /*i18n*/ { id: 'service.ashare.note.routes', message: '{head}、{tail}', values: { head, tail } }
}

export function createAshareRouter(options: RouterOptions): AshareRouter {
  const { base, builtin, store } = options
  const extra: AshareProviderSet = options.providers ?? { list: () => [], watch: () => () => {} }
  const providers = (): readonly AshareProvider[] => [builtin, ...extra.list()]
  const resolve = (capability: AshareCapabilityId) =>
    resolveRoute(providers(), { ...options.defaults, ...store.choices() }, capability)

  function intervalsOf(capability: 'bars.daily' | 'bars.minute'): string[] {
    const resolved = resolve(capability)
    if (!resolved.ok) return []
    const all = capability === 'bars.daily' ? DAILY_INTERVALS : MINUTE_INTERVALS
    const given = resolved.provider.intervals
    return given ? all.filter((interval) => given.includes(interval)) : [...all]
  }

  function info(): SourceInfo {
    const capabilities: SourceInfo['capabilities'] = { ...base.capabilities }
    const gate = (capability: AshareCapabilityId): Capability => {
      const resolved = resolve(capability)
      return resolved.ok ? { ok: true } : { ok: false, reason: resolved.reason }
    }
    capabilities.directory = gate('directory')
    capabilities.quotes = gate('quotes')
    // 五档：#2768 起内置源也有（腾讯行情快照的五档）；生效源是内置、又没声明五档时（测试里的内置桩）沿用 base 的写法。
    const depth = resolve('depth5')
    if (depth.ok || depth.effective !== DEFAULT_ROUTE) capabilities.depth = gate('depth5')
    const usable = new Set([...intervalsOf('bars.daily'), ...intervalsOf('bars.minute')])
    const list = NATIVE_INTERVALS.filter((interval) => usable.has(interval))
    if (list.length > 0) {
      capabilities.bars = { ok: true, intervals: { list, synthesized: [] }, adjust: resolve('adjustFactors').ok }
    } else {
      const daily = resolve('bars.daily')
      const minute = resolve('bars.minute')
      const problem = !daily.ok ? daily.reason : !minute.ok ? minute.reason : null
      // 两项都「能用」却一个周期也没有：provider 的 intervals 写成了空，当没配好。
      capabilities.bars = {
        ok: false,
        reason: barsReason(
          problem ?? {
            code: 'not_configured',
            text: /*i18n*/ { id: 'service.ashare.route.noIntervals', message: '选定的数据源没有给出任何 K 线周期' },
          },
        ),
      }
    }
    const routed = routingMatrix(providers(), store.choices(), options.defaults)
      .filter((row) => row.effective !== DEFAULT_ROUTE)
      .map((row): Message => {
        return /*i18n*/ {
          id: 'service.ashare.note.route',
          message: '{capability} ← {source}',
          values: { capability: row.label, source: row.effectiveName },
        }
      })
    const note: Text =
      routed.length === 0 ? base.note : withRoutes(base.note, routed.slice(1).reduce<Text>(andThen, routed[0]))
    const origin = resolve('quotes').provider?.snapshot?.origin
    const datasets = origin
      ? base.datasets?.map((spec) => (spec.id === CN_SNAPSHOT.id ? { ...spec, origin } : spec))
      : base.datasets
    return { ...base, note, capabilities, datasets }
  }

  const routing: AshareRouting = {
    matrix: () => routingMatrix(providers(), store.choices(), options.defaults),
    async select(capability, source) {
      // 恢复默认永远选得上，哪怕内置没有这项能力（五档）：那一行回到「内置，没有这项数据」。
      if (source === DEFAULT_ROUTE) {
        await store.set(capability, source)
        return { ok: true }
      }
      const provider = providers().find((item) => item.id === source)
      if (!provider) return { ok: false, error: 'unknown_source' }
      if (!provider.provides.includes(capability)) return { ok: false, error: 'not_declared' }
      const unavailable = provider.unavailable?.(capability) ?? null
      if (unavailable) return { ok: false, error: 'not_ready', reason: unavailable }
      await store.set(capability, source)
      return { ok: true }
    },
  }

  const probe = createAshareProbe({
    providers,
    clock: options.clock ?? wallClock,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.log ? { log: options.log } : {}),
  })
  // 一个时钟上的 provider 取数方法只造一份（同 open 里的 route）：封板盘口每轮都来问，不能每轮新开。
  const sealOpened = new WeakMap<ServiceClock, WeakMap<AshareProvider, AshareProviderSource>>()
  const sealDepth: SealDepth = (clock) => {
    const resolved = resolve('depth5')
    if (!resolved.ok)
      return { ok: false, reason: resolved.reason, unsupported: resolved.reason.code === 'source_unsupported' }
    let byProvider = sealOpened.get(clock)
    if (!byProvider) sealOpened.set(clock, (byProvider = new WeakMap()))
    let source = byProvider.get(resolved.provider)
    if (!source) byProvider.set(resolved.provider, (source = resolved.provider.open(clock)))
    if (!source.depthBatch)
      return {
        ok: false,
        unsupported: true,
        reason: {
          code: 'source_unsupported',
          text: /*i18n*/ {
            id: 'service.ashare.route.noDepthBatch',
            message: '选定的五档源 {source} 只能逐只订阅，不能批量取涨跌停池的五档',
            values: { source: resolved.provider.name },
          },
        },
      }
    return { ok: true, batch: source.depthBatch }
  }

  return {
    info,
    routing,
    probe,
    sealDepth,
    watch(listener) {
      const watchAll = () => providers().flatMap((provider) => provider.watch?.(listener) ?? [])
      let stops = watchAll()
      const stopSet = extra.watch(() => {
        for (const stop of stops) stop()
        stops = watchAll()
        listener()
      })
      const stopStore = store.watch(listener)
      return () => {
        stopSet()
        stopStore()
        for (const stop of stops) stop()
      }
    },
    open(clock): ResearchSource {
      // 同一个（provider，时钟）只造一份取数方法；按 provider 对象记，按配置接的那组换掉一个源时旧的跟着作废。
      const opened = new WeakMap<AshareProvider, AshareProviderSource>()
      const route = (capability: AshareCapabilityId): AshareProviderSource => {
        const resolved = resolve(capability)
        if (!resolved.ok) throw failure(resolved.reason)
        let source = opened.get(resolved.provider)
        if (!source) opened.set(resolved.provider, (source = resolved.provider.open(clock)))
        return source
      }
      const fallback = (): AshareProviderSource => {
        let source = opened.get(builtin)
        if (!source) opened.set(builtin, (source = builtin.open(clock)))
        return source
      }
      const unsupported = (capability: AshareCapabilityId) =>
        new WireError('unsupported', `选定的数据源没有${textOf(CAPABILITY_LABELS[capability])}`)
      const feedFor = (interval: string): ServedFeed => {
        const capability = capabilityOfInterval(interval)
        if (!capability) throw new WireError('unsupported', `A 股不提供这个周期：${interval}`)
        const resolved = resolve(capability)
        if (!resolved.ok) throw failure(resolved.reason)
        const given = resolved.provider.intervals
        if (given && !given.includes(interval))
          throw new WireError('unsupported', `${textOf(resolved.provider.name)} 没有 ${interval} 这个周期`)
        const { feed } = route(capability)
        if (!feed) throw unsupported(capability)
        return feed
      }
      const raw: ServedFeed = {
        getBars: async (request) => feedFor(request.interval).getBars(request),
        subscribeBars: (request, onBar, onStatus, onReset) =>
          feedFor(request.interval).subscribeBars(request, onBar, onStatus, onReset),
        subscribeDepth: (request, onDepth, onStatus) => {
          const source = route('depth5')
          const subscribe = source.subscribeDepth ?? source.feed?.subscribeDepth
          if (!subscribe) throw unsupported('depth5')
          return subscribe(request, onDepth, onStatus)
        },
      }
      // 一字板今天这根的参考昨收：取行情报价自带的昨收（订一次、收到第一份就退订；取不到不挡行情，见 today-reference.ts）。
      const quoteOf = (symbol: string, signal: AbortSignal) =>
        new Promise<TodayQuote | null>((resolve, reject) => {
          const { subscribeQuotes } = route('quotes')
          if (!subscribeQuotes) return reject(unsupported('quotes'))
          let stop: (() => void) | undefined
          let settled = false
          const done = (value: TodayQuote | null, error?: unknown) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            queueMicrotask(() => stop?.())
            if (error) reject(error)
            else resolve(value)
          }
          const timer = setTimeout(() => done(null), 8000)
          signal.addEventListener('abort', () => done(null), { once: true })
          stop = subscribeQuotes(
            [symbol],
            (quotes) => {
              const found = quotes.get(symbol)
              if (found?.prevClose && found.quoteTime)
                done({ prevClose: found.prevClose, date: beijingDate(found.quoteTime) })
            },
            (live) => {
              if (!live) done(null, new Error('行情没连上'))
            },
          )
          if (settled) queueMicrotask(() => stop?.())
        })
      const feed = withAdjustment(withTodayReference(raw, quoteOf), {
        factors: async (symbol, signal) => {
          const { factors } = route('adjustFactors')
          if (!factors) throw unsupported('adjustFactors')
          return factors(symbol, signal)
        },
      })
      const venues: readonly string[] = ASHARE_VENUES
      return {
        feed,
        directory: async () => {
          const { directory } = route('directory')
          if (!directory) throw unsupported('directory')
          const found = await directory()
          // 组合层只供 A 股：目录里别的交易所的品种（模拟行情的虚拟品种）不进来。
          return {
            instruments: found.instruments.filter((instrument) => venues.includes(instrument.venue)),
            quotes: found.quotes,
          }
        },
        subscribeQuotes: (refs, onQuotes, onStatus) => {
          const { subscribeQuotes } = route('quotes')
          if (!subscribeQuotes) throw unsupported('quotes')
          return subscribeQuotes(refs, onQuotes, onStatus)
        },
        orderQuotes: (refs, onQuotes, onStatus) => {
          const resolved = resolve('quotes')
          const source = resolved.ok && resolved.provider.exchangeTimed ? route('quotes') : fallback()
          const subscribe = source.orderQuotes ?? source.subscribeQuotes
          if (!subscribe) throw unsupported('quotes')
          return subscribe(refs, onQuotes, onStatus)
        },
        query: async (dataset, params, signal) => {
          if (dataset === CN_SNAPSHOT.id) {
            const resolved = resolve('quotes')
            if (!resolved.ok && resolved.provider?.snapshot) throw failure(resolved.reason)
            const snapshot = resolved.provider?.snapshot
            if (snapshot) return snapshotQuery(params, () => snapshot.load(signal))
          }
          return options.query(dataset, params, signal)
        },
        dailyArchive: options.dailyArchive,
      }
    },
  }
}
