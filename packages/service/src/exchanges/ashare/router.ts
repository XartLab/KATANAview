// SPDX-License-Identifier: AGPL-3.0-only
// A 股的组合层（#1614）：对外还是一个 ashare 数据源（前端、面板、Agent 不用改），里面按能力路由（routing.ts）把每个请求转给生效源的 provider：
//   directory → 品种目录；bars.daily / bars.minute → 按请求的周期分（日、周、月线 / 1、5、15、30、60 分钟）；quotes → 实时行情；
//   adjustFactors → 前、后复权用的因子（复权由这里统一按比例算，provider 只给不复权价与因子，所以日K 与复权因子可以来自不同的源）；depth5 → 盘口；
//   financials → 数据集 cn.financials 的取表（#3021：数据集里只有它跟能力路由走，别的照旧由内置源取）。
// 每项能力最近一次真取数的结果记在内存里（LastFetch），设置页每行写「最近一次 成 / 没成、几点」。
// 没手动选过的能力是自动的（用户 2026-12-30 定）：默认源在前，取不到就换下一家，好了换回（规则在 failover.ts，订阅的换法在 failover-subscribe.ts）；
//   换之前 K 线先核对口径，对不上不换。
// 手动选定的取不到就报原因（带 provider 给的原因码与说明），不换源；没声明这项能力的 provider 选不上（select 校验），库里留着旧选择而 provider 不在了 / 不提供了，
// 也是报原因。能力声明（info）随路由和 provider 的就绪状态变：声明不了的能力写原因，note 写「日K ← <源名>」（只列和默认不同的）。
// 改了选择只管新开的取数：已经订着的 K 线、行情不会因为改选择中途换源（重新打开图表生效）。
// 请求时才查路由，不在 open 时定死：一个时钟上的数据源对象建一次，路由怎么变它都不用重建。

import { CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { snapshotQuery } from './datasets.ts'
import { withAdjustment } from '@katanaview/market/adjust'
import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import { WireError, type Capability, type Reason, type SourceInfo } from '@katanaview/market/wire/protocol'
import { type ServedFeed, type ServedSource, type ServedStatusListener } from '@katanaview/market/wire/source'
import type { DailyArchive, ResearchSource } from '../../research/market-data.ts'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import type { referencePrices } from './daily-bars.ts'
import { NATIVE_INTERVALS } from './periods.ts'
import { createAshareProbe, type AshareProbe } from './probe.ts'
import type { Bar } from '@katanaview/market/datafeed'
import { createBasisLedger, createHealthBook, PATIENCE_MS } from './failover.ts'
import { subscribeWithFailover, type Sink } from './failover-subscribe.ts'
import {
  autoOrder,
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
  type AutoState,
  type LastFetch,
  type Resolved,
  type RouteRow,
  type RoutingStore,
  type RoutingChoices,
} from './routing.ts'
import { ASHARE_VENUES } from './symbols.ts'
import { rateBoard, type LimiterIdentity, type LimiterSnapshot, type Metered } from '../rate-meter.ts'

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

export type AshareRouter = SourceAdapter & {
  routing: AshareRouting
  probe: AshareProbe
  sealDepth: SealDepth
  /** 内置公开数据各请求口的限频快照（#3002）：「数据」面板的限速排队读它。 */
  rate(): LimiterSnapshot[]
}

export type RouterOptions = {
  references?: ReturnType<typeof referencePrices>
  /** 不带路由的能力声明（ashareInfo()）：数据集、目录与行情之外的缺项原样用它。 */
  base: SourceInfo
  /** 内置的 A 股公开数据：永远在候选里，默认路由指向它。 */
  builtin: AshareProvider
  /** 数据集（query.get）由内置的取：它们是标准数据集，选源另有一套（偏好 datasetSources），不跟能力路由走；只有 cn.financials 按 financials 的路由取（#3021）。 */
  query: NonNullable<ServedSource['query']>
  /** 内置公开数据的各请求口与经它取的数据集（#3002）；不给是没有（测试里的内置桩）。 */
  limiters?: readonly (LimiterIdentity & { meter: Metered })[]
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

/** 换源前核对口径最多等多久：同一次分批请求的耐心（failover.ts 的 PATIENCE_MS）的两倍，要取两段。 */
const ADMIT_MS = 2 * PATIENCE_MS
/** 图上是离线历史时，多久试一次联网的历史回来没有：同换回前一家的查看间隔（failover-subscribe.ts）。 */
const PROBE_MS = 15_000

/** 一条路由的原因拼成能力声明的错误：原因码与说明原样给前端。 */
/** 订阅报断开却没带原因时记的话。 */
const PUSH_LOST: Message = /*i18n*/ { id: 'service.ashare.pushLost', message: '推送断开' }

const failure = (problem: Reason) => new WireError('source_error', textOf(problem.text), problem)

/** 能力声明里的「缺」：bars 不能写 source_unsupported（那会被当成「只提供表格的数据源」，servesBars），换成没配好。 */
const barsReason = (problem: Reason): Reason =>
  problem.code === 'source_unsupported' ? { code: 'not_configured', text: problem.text } : problem

/** 取数失败时记下的原因：带原因的 WireError 用它的原因文字（可翻译），别的用错误原文。 */
const failureText = (error: unknown): Text =>
  error instanceof WireError && error.reason
    ? error.reason.text
    : error instanceof Error
      ? error.message
      : String(error)

/** 北京时间的「月-日 时:分」，日线只写到日；不是今年的带年份。 */
function shortTime(at: number, now: number, daily: boolean): string {
  const [text, today] = [at, now].map((time) => new Date(time + 8 * 3_600_000).toISOString())
  return text!.slice(text!.slice(0, 4) === today!.slice(0, 4) ? 5 : 0, daily ? 10 : 16).replace('T', ' ')
}

/** 全断了的一句话，图和面板上直接写它。各家为什么取不到记在「最近一次取数」里，设置的数据源页看。 */
const stopped = (until: string | null): Message =>
  until === null
    ? /*i18n*/ { id: 'service.ashare.down.never', message: '行情断了，会自动重试' }
    : /*i18n*/ {
        id: 'service.ashare.down.since',
        message: '行情断了，数据停在 {time}，会自动重试',
        values: { time: until },
      }

/** 看图时各家都没取到：图上不列各家的原因。 */
const NOTHING: Message = /*i18n*/ {
  id: 'service.ashare.route.nothing',
  message: '各家来源都没取到，原因见「设置 › 数据源」',
}

/** 换过来的这家跟图上已有的口径对不上：这次不用它，但它没坏。 */
class BasisMismatch extends WireError {
  constructor(source: Text) {
    const text: Message = /*i18n*/ {
      id: 'service.ashare.route.basis',
      message: '{source} 的价格口径跟图上已有的对不上（或没法核对），不换',
      values: { source },
    }
    super('source_error', textOf(text), { code: 'error', text })
  }
}

/** 离线的那份翻到头了：是它够不着，不是没有更早的。 */
class OutOfReach extends WireError {
  constructor(source: Text) {
    const text: Message = /*i18n*/ {
      id: 'service.ashare.route.reach',
      message: '{source} 的本机数据够不到要的这一段',
      values: { source },
    }
    super('source_error', textOf(text), { code: 'error', text })
  }
}

/** 离线数据不顶掉图上的联网数据。 */
class KeepShown extends WireError {
  constructor(source: Text) {
    const text: Message = /*i18n*/ {
      id: 'service.ashare.route.keep',
      message: '{source} 是离线数据，图上已有的更合适，不换',
      values: { source },
    }
    super('source_error', textOf(text), { code: 'error', text })
  }
}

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
  // 停用多久是对上游说的，用真实时间，不用回放的时钟。
  const wall = options.clock ?? wallClock
  /** 每项能力 × 每家的健康：一家的行情坏了，不连累它的目录。 */
  const book = createHealthBook((key, until) =>
    options.log?.(`A 股数据源：${key} 停用到 ${new Date(until).toISOString()}，自动换别家`),
  )
  const healthKey = (capability: AshareCapabilityId, id: string) => `${capability}@${id}`
  const manual = (capability: AshareCapabilityId) => store.choices()[capability] !== undefined
  /** 自动时能用的几家，按顺序；手动选定的是空的（不换）。 */
  const orderOf = (capability: AshareCapabilityId): AshareProvider[] =>
    manual(capability) ? [] : autoOrder(providers(), options.defaults ?? {}, capability)
  function resolve(capability: AshareCapabilityId): Resolved {
    // 离线的不算「现在用谁」：它只在一次取数里联网的全没取到时顶上。
    const order = orderOf(capability).filter((item) => !item.offline)
    if (order.length === 0) return resolveRoute(providers(), { ...options.defaults, ...store.choices() }, capability)
    const keys = order.map((item) => healthKey(capability, item.id))
    const provider = order[keys.indexOf(book.choose(keys, wall.now()).source!)]!
    return { ok: true, provider, effective: provider.id }
  }
  /** 自动选用的现状（界面写状态用）；手动选定的没有。 */
  function autoOf(capability: AshareCapabilityId): AutoState | undefined {
    const order = orderOf(capability).filter((item) => !item.offline)
    if (order.length === 0) return undefined
    const keys = order.map((item) => healthKey(capability, item.id))
    const outer = book.choose(keys, wall.now())
    const provider = order[keys.indexOf(outer.source!)]!
    const inner = provider.using?.(capability) ?? null
    const last = book.of(outer.source!).lastOkAt
    // 只有内置这一家、或它正排第一在用：写它里面几家上游的情形。外层只记得「上次断过」，没人再问时会一直停在全断。
    if (inner && (outer.why === 'preferred' || order.length === 1))
      return { using: inner.name, why: inner.choice.why, retryAt: inner.choice.retryAt, lastOkAt: last }
    return { using: provider.name, why: outer.why, retryAt: outer.retryAt, lastOkAt: last }
  }

  // 每项能力最近一次真取数（设置页「最近一次」）：只在内存里，服务重启从空开始。
  const fetched = new Map<AshareCapabilityId, LastFetch>()
  // source 是发起请求 / 建立订阅那一刻的生效源，由调用方在那时取：完成时再解析，请求进行中换了源就会记到新源名下（#3024 Codex P2）。
  const record = (capability: AshareCapabilityId, source: string, at: number, error?: unknown) => {
    fetched.set(
      capability,
      error === undefined ? { source, at, ok: true } : { source, at, ok: false, error: failureText(error) },
    )
  }
  /** 请求本身被拒（参数不对、品种不归这类数据），还没轮到源取数：不记到源名下。 */
  const rejected = (error: unknown) =>
    error instanceof WireError && (error.code === 'invalid_request' || error.reason?.code === 'source_unsupported')
  /**
   * 一个订阅的最近一次取数：第一份数据算成，断开记原因，恢复再记成；来源固定为建立订阅那一刻的生效源。
   * 断开以后只认状态回调报的恢复：行情缺几只时，报断开的同一轮还会推其余几只。
   */
  function subscriptionFetch(capability: AshareCapabilityId, source: string, clock: ServiceClock) {
    let state: 'waiting' | 'live' | 'down' = 'waiting'
    return {
      data() {
        if (state !== 'waiting') return
        state = 'live'
        record(capability, source, clock.now())
      },
      status(live: boolean, message?: Text) {
        if (!live) {
          state = 'down'
          const text = message ?? PUSH_LOST
          record(capability, source, clock.now(), failure({ code: 'disconnected', text }))
        } else if (state === 'down') {
          state = 'live'
          record(capability, source, clock.now())
        }
      },
    }
  }
  /**
   * 一次请求式的取数：成了记成，抛错记原因再原样抛出去。自动时一家没取到就问下一家，都没取到抛第一家的原因；
   * 请求本身被拒（参数不对）、调用方取消了的不换。手动选定的只问它一家。
   */
  async function tracked<T>(
    capability: AshareCapabilityId,
    clock: ServiceClock,
    run: (provider: AshareProvider) => Promise<T>,
    signal?: AbortSignal,
    /** 这一家给不给得了这次要的（周期）：给不了的不问，也不算它没取到。 */
    serves: (provider: AshareProvider) => boolean = () => true,
    /** 这次请求许不许用离线数据：不许的当离线来源不存在。 */
    allowOffline = false,
  ): Promise<T> {
    const at = clock.now()
    // 用户自己选定的不在这份顺序里（orderOf 给空的），走下面那条路，对谁都给。
    const order = orderOf(capability).filter((item) => serves(item) && (allowOffline || !item.offline))
    if (order.length === 0) {
      const resolved = resolve(capability)
      try {
        if (!resolved.ok) throw failure(resolved.reason)
        const value = await run(resolved.provider)
        record(capability, resolved.effective, at)
        return value
      } catch (error) {
        if (!rejected(error)) record(capability, resolved.effective, at, error)
        throw error
      }
    }
    const byKey = new Map(order.map((item) => [healthKey(capability, item.id), item]))
    let first: { error: unknown; source: string } | null = null
    for (const key of book.plan([...byKey.keys()], wall.now(), (item) => !!byKey.get(item)!.offline)) {
      const provider = byKey.get(key)!
      try {
        const value = await run(provider)
        // 离线的顶上了不算取到：联网的健康与「最近一次」照它们没取到记。
        if (!provider.offline) {
          book.ok(key, wall.now())
          record(capability, provider.id, at)
        } else if (first) record(capability, first.source, at, first.error)
        return value
      } catch (error) {
        if (rejected(error) || signal?.aborted) throw error
        if (!(error instanceof BasisMismatch) && !provider.offline) book.fail(key, wall.now())
        first ??= { error, source: provider.id }
      }
    }
    record(capability, first!.source, at, first!.error)
    throw first!.error
  }

  const gives = (provider: AshareProvider, interval: string) => provider.intervals?.includes(interval) ?? true
  /** 每张图最近给出去的几根、哪家给的：换一家来接之前拿它核对口径。 */
  const shown = createBasisLedger<Bar>()
  // 下面三份按图（品种 × 底周期）记；几个面板、窗口和复权的周线、月线会共用一个键。
  /** 开着的图：看图的订阅各留一个「联网的回来了」的回调；提醒这类订阅不算图开着。 */
  const watched = new Map<string, Set<() => void>>()
  /** 开着、且最新一段是联网取到的图，和图上最后一根柱的时间。 */
  const online = new Map<string, number>()
  /** 最新一段拿离线历史答过、联网的还没取回来的图。limit 是那次要几根，试联网时照样要。 */
  const offlined = new Map<string, { limit: number }>()
  const join = (chart: string, recover: () => void) => {
    const views = watched.get(chart) ?? new Set()
    watched.set(chart, views.add(recover))
    return () => {
      views.delete(recover)
      if (views.size > 0) return
      watched.delete(chart)
      online.delete(chart)
      offlined.delete(chart)
    }
  }
  /** 联网的最新一段取到了：这个键上开着的图全都整段重取，不论是谁取到的。 */
  const recovered = (chart: string) => {
    if (offlined.delete(chart)) for (const recover of watched.get(chart) ?? []) recover()
  }

  function intervalsOf(capability: 'bars.daily' | 'bars.minute'): string[] {
    const resolved = resolve(capability)
    if (!resolved.ok) return []
    const all = capability === 'bars.daily' ? DAILY_INTERVALS : MINUTE_INTERVALS
    const given = resolved.provider.intervals
    if (orderOf(capability).some((item) => !item.intervals)) return [...all]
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
    const routed = routingMatrix(providers(), store.choices(), options.defaults, resolve)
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
    matrix: () =>
      routingMatrix(providers(), store.choices(), options.defaults, resolve).map((row) => {
        const last = fetched.get(row.id)
        const auto = autoOf(row.id)
        return { ...row, ...(last ? { lastFetch: last } : {}), ...(auto ? { auto } : {}) }
      }),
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

  const rate = rateBoard(() => options.limiters ?? [])
  return {
    info,
    routing,
    probe,
    sealDepth,
    rate: rate.snapshots,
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
      const openOf = (provider: AshareProvider): AshareProviderSource => {
        let source = opened.get(provider)
        if (!source) opened.set(provider, (source = provider.open(clock)))
        return source
      }
      const route = (capability: AshareCapabilityId): AshareProviderSource => {
        const resolved = resolve(capability)
        if (!resolved.ok) throw failure(resolved.reason)
        return openOf(resolved.provider)
      }
      /**
       * 一个订阅：自动时断了换下一家、好了换回（failover-subscribe.ts）；手动选定的只订它一家，断了就报断开。
       * attach 在一家上订，把数据与状态交给 sink；recorded 为假的不记「最近一次取数」（盯价的跟界面那份重复）。
       */
      const subscribed = (
        capability: AshareCapabilityId,
        attach: (provider: AshareProvider, sink: Sink) => () => void,
        onStatus: ServedStatusListener | undefined,
        extra: {
          serves?: (provider: AshareProvider) => boolean
          admit?: (source: AshareProvider) => Promise<boolean>
          /**
           * 面板上最后那份数据本身是什么时候的，全断时写给用户看。不能用收到推送的时刻：周末照样在轮询，周五的数据会写成周日的。
           * 数据里不带时间的不给，就不写停在哪。
           */
          until?: () => number | null
        } = {},
        recorded = true,
      ): (() => void) => {
        const open = (provider: AshareProvider, sink: Sink) => {
          const fetch = recorded ? subscriptionFetch(capability, provider.id, clock) : null
          return attach(provider, {
            data(deliver) {
              fetch?.data()
              sink.data(deliver)
            },
            status(live, message) {
              fetch?.status(live, message)
              sink.status(live, message)
            },
          })
        }
        const byKey = () =>
          new Map(
            orderOf(capability)
              .filter((item) => extra.serves?.(item) ?? true)
              .map((item) => [healthKey(capability, item.id), item]),
          )
        try {
          if (byKey().size === 0) {
            const resolved = resolve(capability)
            if (!resolved.ok) throw failure(resolved.reason)
            return open(resolved.provider, {
              data: (deliver) => deliver(),
              status: (live, message) => onStatus?.(live, message),
            })
          }
          const { admit } = extra
          return subscribeWithFailover({
            order: () => [...byKey().keys()],
            book,
            clock: wall,
            open: (key, sink) => {
              const provider = byKey().get(key)
              if (!provider) throw unsupported(capability)
              return open(provider, {
                data: sink.data,
                status: sink.status,
              })
            },
            ...(admit
              ? {
                  admit: async (key: string) => {
                    const provider = byKey().get(key)
                    return provider ? admit(provider) : false
                  },
                }
              : {}),
            onStatus: (live, message) => {
              const at = extra.until?.() ?? null
              onStatus?.(
                live,
                live || message === undefined
                  ? message
                  : stopped(at === null ? null : shortTime(at, clock.now(), capability === 'bars.daily')),
              )
            },
          })
        } catch (error) {
          if (recorded) record(capability, resolve(capability).effective, clock.now(), error)
          throw error
        }
      }
      const unsupported = (capability: AshareCapabilityId) =>
        new WireError('unsupported', `选定的数据源没有${textOf(CAPABILITY_LABELS[capability])}`)
      /** 这个周期归哪项能力；不是 A 股的周期、或生效源没有它，直接拒掉（没问到源，不记取数）。 */
      const served = (interval: string): 'bars.daily' | 'bars.minute' => {
        const capability = capabilityOfInterval(interval)
        if (!capability) throw new WireError('unsupported', `A 股不提供这个周期：${interval}`)
        // 自动时只要有一家给这个周期就行，取数时跳过不给的。
        if (orderOf(capability).some((item) => gives(item, interval))) return capability
        const resolved = resolve(capability)
        const given = resolved.ok ? resolved.provider.intervals : undefined
        if (resolved.ok && given && !given.includes(interval))
          throw new WireError('unsupported', `${textOf(resolved.provider.name)} 没有 ${interval} 这个周期`)
        return capability
      }
      const feedOf = (provider: AshareProvider, capability: AshareCapabilityId): ServedFeed => {
        const { feed } = openOf(provider)
        if (!feed) throw unsupported(capability)
        return feed
      }
      const chartOf = (request: { symbol: string; interval: string }) => `${request.symbol}|${request.interval}`
      const raw: ServedFeed = {
        getBars: async (request) => {
          const capability = served(request.interval)
          const chart = chartOf(request)
          const latest = request.end === undefined
          const viewing = request.offline !== undefined
          const loaded = await tracked(
            capability,
            clock,
            async (provider) => {
              if (!gives(provider, request.interval)) throw unsupported(capability)
              const from = feedOf(provider, capability)
              const bars = await from.getBars(request)
              const overlap = (range: object) => from.getBars({ ...request, ...range })
              // 手动选定的照选的来：换源是用户自己决定的，不核对、不另外标。
              if (manual(capability)) {
                shown.keep(chart, provider.id, bars)
                return bars
              }
              if (provider.offline) {
                if (bars.length === 0) throw new OutOfReach(provider.name)
                // 图上是联网的数据：离线的只能往左补更早的，口径对得上才给，不进账本。
                if (online.has(chart)) {
                  if (latest || bars.at(-1)!.time >= (shown.latest(chart) ?? Infinity))
                    throw new KeepShown(provider.name)
                  if ((await shown.admits(chart, provider.id, bars, overlap)) !== 'same')
                    throw new BasisMismatch(provider.name)
                }
                const through = provider.offline.through(request.symbol, request.interval)
                // 只是往左补时落到离线的，最新一段还是原来那份，实时照推。
                if (latest) offlined.set(chart, { limit: request.limit })
                request.offline!({ source: textOf(provider.name), through })
                return bars
              }
              if ((await shown.admits(chart, provider.id, bars, overlap)) !== 'same')
                throw new BasisMismatch(provider.name)
              shown.keep(chart, provider.id, bars)
              if (latest) {
                if (request.offline && watched.has(chart) && bars.length > 0) online.set(chart, bars.at(-1)!.time)
                recovered(chart)
              }
              return bars
            },
            request.signal,
            (provider) => gives(provider, request.interval),
            viewing,
          ).catch((error: unknown) => {
            // 完整的原因 tracked 已经记下；手动选定的只有那一家，它的原话照说，请求被拒、周期不支持也照原话。
            if (!viewing || manual(capability) || request.signal?.aborted || rejected(error)) throw error
            if (error instanceof WireError && error.code !== 'source_error') throw error
            throw new WireError('source_error', textOf(NOTHING), { code: 'error', text: NOTHING })
          })
          return options.references ? options.references(request, loaded) : loaded
        },
        subscribeBars: (request, onBar, onStatus, onReset) => {
          const capability = served(request.interval)
          const chart = chartOf(request)
          const viewing = request.offline === true
          /** 这个订阅推过的最后一根柱的时间。 */
          let pushed: number | null = null
          let probing = false
          let probedAt = -Infinity
          /**
           * 图上是离线历史时又收到了实时的东西：先试一下联网的历史取不取得到。取到了叫图整段重取（补上缺口），之后才接实时；
           * 取不到就一直报断开、不推柱，免得停在某天的历史后面接一根今天的。
           */
          const stale = (): boolean => {
            const mark = viewing ? offlined.get(chart) : undefined
            if (!mark) return false
            if (probing || wall.now() - probedAt < PROBE_MS) return true
            probing = true
            probedAt = wall.now()
            raw
              .getBars({
                symbol: request.symbol,
                interval: request.interval,
                limit: mark.limit,
                signal: AbortSignal.timeout(ADMIT_MS),
              })
              // 还取不到：原因已经记在「最近一次取数」里。
              .catch(() => {})
              .finally(() => {
                probing = false
              })
            return true
          }
          // 图上是离线历史时停在哪天由图自己写（取数的回答里带着），这里只管断没断。
          const report: ServedStatusListener = (live, message) => {
            if (live && stale()) return
            onStatus?.(live, message)
          }
          const stop = subscribed(
            capability,
            (provider, sink) =>
              feedOf(provider, capability).subscribeBars(
                request,
                (bar) =>
                  sink.data(() => {
                    if (stale()) return
                    pushed = Math.max(pushed ?? bar.time, bar.time)
                    onBar(bar)
                  }),
                (live, message) => sink.status(live, message),
                onReset,
              ),
            report,
            {
              until: () => {
                const drawn = viewing ? online.get(chart) : undefined
                return drawn === undefined ? pushed : Math.max(drawn, pushed ?? drawn)
              },
              // 离线数据没有实时，不拿它接订阅：自动时联网的全断了就报断开。
              serves: (provider) => gives(provider, request.interval) && (manual(capability) || !provider.offline),
              admit: async (provider) => {
                const from = feedOf(provider, capability)
                const ask = (range: object) =>
                  from.getBars({
                    ...request,
                    offline: undefined,
                    limit: 10,
                    signal: AbortSignal.timeout(ADMIT_MS),
                    ...range,
                  })
                return (await shown.admits(chart, provider.id, await ask({}), ask)) === 'same'
              },
            },
          )
          const leave = viewing
            ? join(chart, () => {
                onReset?.()
                onStatus?.(true)
              })
            : undefined
          // 收盘以后订阅没有动静：定时试，联网一恢复图就重取。
          const retry = viewing ? clock.every(PROBE_MS, () => void stale()) : undefined
          return () => {
            retry?.()
            leave?.()
            stop()
          }
        },
        subscribeDepth: (request, onDepth, onStatus) => {
          let bookAt: number | null = null
          return subscribed(
            'depth5',
            (provider, sink) => {
              const source = openOf(provider)
              const subscribe = source.subscribeDepth ?? source.feed?.subscribeDepth
              if (!subscribe) throw unsupported('depth5')
              return subscribe(
                request,
                (update) =>
                  sink.data(() => {
                    bookAt = update.time
                    onDepth(update)
                  }),
                (live, message) => sink.status(live, message),
              )
            },
            onStatus,
            { until: () => bookAt },
          )
        },
      }
      const feed = withAdjustment(raw, {
        factors: (symbol, signal) =>
          tracked(
            'adjustFactors',
            clock,
            async (provider) => {
              const { factors } = openOf(provider)
              if (!factors) throw unsupported('adjustFactors')
              return factors(symbol, signal)
            },
            signal,
          ),
      })
      const venues: readonly string[] = ASHARE_VENUES
      return {
        feed,
        directory: () =>
          tracked('directory', clock, async (provider) => {
            const { directory } = openOf(provider)
            if (!directory) throw unsupported('directory')
            const found = await directory()
            // 组合层只供 A 股：目录里别的交易所的品种（模拟行情的虚拟品种）不进来。
            return {
              instruments: found.instruments.filter((instrument) => venues.includes(instrument.venue)),
              quotes: found.quotes,
            }
          }),
        subscribeQuotes: (refs, onQuotes, onStatus) =>
          subscribed(
            'quotes',
            (provider, sink) => {
              const { subscribeQuotes } = openOf(provider)
              if (!subscribeQuotes) throw unsupported('quotes')
              return subscribeQuotes(
                refs,
                (quotes) => sink.data(() => onQuotes(quotes)),
                (live, message) => sink.status(live, message),
              )
            },
            onStatus,
          ),
        watchQuotes: (refs, onQuotes, onStatus) =>
          subscribed(
            'quotes',
            (provider, sink) => {
              const source = openOf(provider)
              const subscribe = source.watchQuotes ?? source.subscribeQuotes
              if (!subscribe) throw unsupported('quotes')
              return subscribe(
                refs,
                (quotes) => sink.data(() => onQuotes(quotes)),
                (live, message) => sink.status(live, message),
              )
            },
            onStatus,
            {},
            false,
          ),
        factors: async (symbol, signal) => {
          const { factors } = route('adjustFactors')
          if (!factors) throw unsupported('adjustFactors')
          return factors(symbol, signal)
        },
        orderQuotes: (refs, onQuotes, onStatus) => {
          const resolved = resolve('quotes')
          const source = resolved.ok && resolved.provider.exchangeTimed ? openOf(resolved.provider) : openOf(builtin)
          const subscribe = source.orderQuotes ?? source.subscribeQuotes
          if (!subscribe) throw unsupported('quotes')
          return subscribe(refs, onQuotes, onStatus)
        },
        query: async (dataset, params, signal) => {
          if (dataset === CN_SNAPSHOT.id) {
            const resolved = resolve('quotes')
            if (!resolved.ok && resolved.provider?.snapshot) throw failure(resolved.reason)
            const snapshot = resolved.provider?.snapshot
            if (snapshot)
              try {
                return await snapshotQuery(params, () => snapshot.load(signal))
              } catch (error) {
                if (manual('quotes') || signal.aborted || rejected(error)) throw error
                // 自动时换内置的全市场快照接着给。
                options.log?.('A 股全市场快照：这家没取到，换内置的', error)
              }
          }
          // 财务报表（#3021）按 financials 的路由取：选定的取不到报原因，不换回内置的；别的数据集照旧给内置的。
          if (dataset !== CN_FINANCIALS.id) return options.query(dataset, params, signal)
          return tracked(
            'financials',
            clock,
            async (provider) => {
              const { financials } = openOf(provider)
              if (!financials) throw unsupported('financials')
              return financials(params, signal)
            },
            signal,
          )
        },
        dailyArchive: options.dailyArchive,
      }
    },
  }
}
