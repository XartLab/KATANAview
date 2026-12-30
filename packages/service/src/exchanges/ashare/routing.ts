// SPDX-License-Identifier: AGPL-3.0-only
// A 股的能力路由（#1614，父规格 #1613）：A 股这一个数据源（ashare）的六种能力，每一种单独选一个数据源来提供；默认都是内置的「A 股公开数据」。
// 形状照 TSP 的能力路由矩阵（shy3130/tick-stock-panel，MIT，2026-11-06 读 backend/app/data_providers/capabilities.py）：
// 能力注册表（每项一个默认源）、候选只列「声明了这项能力」的源、声明了没就绪的放进 pending 带原因（界面置灰）、
// usable = 生效源现在能不能真提供。代码是 TypeScript 自己写的，没有照搬 Python；TSP 的 TickFlow 档位在这里没有对应物，不要。
// 没选过的能力是自动的（用户 2026-12-30 定）：按固定顺序在能用的源之间自己换（failover.ts、router.ts）。用户手动选定的照它走：
// 取不到就报原因、不偷偷换源（决策记录 0030 对数据集选源的规矩）；TSP 偏好里存了不合法的源会静默回退默认，这里不会。
//
// 一个数据源怎么声明「我能给 A 股的哪些能力」：交一个 AshareProvider（见下），登记进 AshareProviderSet。内置的、开发入口的模拟行情、
// 本地通达信目录（#1616）、按配置接的行情源（#1615）都是它的实现；组合层（router.ts）按路由把请求转给生效源的 provider。

import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Choice } from './failover.ts'
import type { AdjustFactor } from '@katanaview/market/adjust'
import type { DatasetTable, DatasetOrigin } from '@katanaview/market/wire/dataset'
import type { SealQuote } from '@katanaview/market/wire/cn/seals'
import type { Message, Text } from '@katanaview/market/wire/message'
import type { Reason, ReasonCode } from '@katanaview/market/wire/protocol'
import type { ServedFeed, ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'

/**
 * 能力注册表的顺序就是设置页的顺序：目录在前，后面照 TSP（日K、复权因子、实时行情、分钟K、五档盘口、财务）。
 * 财务报表（financials，#3021）是标准数据集 cn.financials（market wire/cn/financials.ts）的取表，照 TSP capabilities.py 的 `financial`
 * （d552e7f 读：指标与三大报表）；只有它一个数据集跟能力路由走，别的数据集照旧由内置源取（见 router.ts 的 query）。
 */
export const ASHARE_CAPABILITIES = [
  'directory',
  'bars.daily',
  'adjustFactors',
  'quotes',
  'bars.minute',
  'depth5',
  'financials',
] as const
export type AshareCapabilityId = (typeof ASHARE_CAPABILITIES)[number]

export const isAshareCapability = (value: unknown): value is AshareCapabilityId =>
  (ASHARE_CAPABILITIES as readonly unknown[]).includes(value)

/** 默认源：内置的 A 股公开数据（数据源 id 与对外的 ashare 一样）。 */
export const DEFAULT_ROUTE = 'ashare'

/** 给人看的能力名：设置页和能力声明的 note（「日K ← 模拟行情」）都用它，只在这里写一处。 */
export const CAPABILITY_LABELS: Readonly<Record<AshareCapabilityId, Message>> = {
  directory: /*i18n*/ { id: 'service.ashare.cap.directory', message: '品种目录' },
  'bars.daily': /*i18n*/ { id: 'service.ashare.cap.daily', message: '日K' },
  adjustFactors: /*i18n*/ { id: 'service.ashare.cap.adjustFactors', message: '复权因子' },
  quotes: /*i18n*/ { id: 'service.ashare.cap.quotes', message: '实时行情' },
  'bars.minute': /*i18n*/ { id: 'service.ashare.cap.minute', message: '分钟K' },
  depth5: /*i18n*/ { id: 'service.ashare.cap.depth5', message: '五档盘口' },
  financials: /*i18n*/ { id: 'service.ashare.cap.financials', message: '财务报表' },
}

/** 日K 这一类的周期（日、周、月线）与分钟K 这一类（图表包的周期 id，同 periods.ts）。 */
export const DAILY_INTERVALS: readonly string[] = ['D', 'W', 'MN']
export const MINUTE_INTERVALS: readonly string[] = ['M1', 'M5', 'M15', 'M30', 'H1']

/** 一个周期归哪项能力；不是 A 股的周期（秒线、2 分钟……）是 null。 */
export const capabilityOfInterval = (interval: string): 'bars.daily' | 'bars.minute' | null =>
  DAILY_INTERVALS.includes(interval) ? 'bars.daily' : MINUTE_INTERVALS.includes(interval) ? 'bars.minute' : null

/**
 * 一个 provider 在某个时钟上的取数方法：形状同 ServedSource（feed、directory、subscribeQuotes），多一个 factors。
 * 只写自己声明了的那几项；没写的方法组合层不会去调。价格一律是**不复权**价（复权由组合层按路由的 factors 统一算），
 * 量是股，日线时间是交易日 UTC 0 点（同 periods.ts 的约定）。取不到抛带原因的 WireError，组合层原样传出去。
 */
export type AshareProviderSource = Pick<ServedSource, 'directory' | 'subscribeQuotes'> & {
  /** bars.daily / bars.minute：getBars、subscribeBars；depth5：subscribeDepth（五档以内，盘口的形状同别的数据源）。 */
  feed?: ServedFeed
  /** 同 subscribeQuotes，价没变、交易所时刻往前走了也推：给下单核对与模拟撮合用。 */
  orderQuotes?: ServedSource['subscribeQuotes']
  watchQuotes?: ServedSource['subscribeQuotes']
  /** 只供五档的源不用声明 K 线。 */
  subscribeDepth?: ServedFeed['subscribeDepth']
  /** adjustFactors：这个品种的后复权因子，按生效时间从早到晚，比例口径（见市场包 adjust.ts）；没有除权的品种给空表。 */
  factors?: (symbol: string, signal: AbortSignal) => Promise<readonly AdjustFactor[]>
  /**
   * depth5 的批量取（#2768，涨跌停池的封板盘口用）：一批品种（ref）一次的五档快照，量是股；上游没给的品种没有条目。
   * 只有 subscribeDepth 的源不写它：封板盘口那边照实写「选定的五档源不能批量取」。
   */
  depthBatch?: (refs: readonly string[], signal: AbortSignal) => Promise<ReadonlyMap<string, SealQuote>>
  /** financials：标准数据集 cn.financials 的一张表（参数同它的定义：symbol），行按报告期从新到旧。 */
  financials?: (params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>
}

/** 一个能给 A 股提供能力的数据源。 */
export type AshareProvider = {
  /** 路由里存的就是它，也是候选的编号；同一个服务里不重复。 */
  id: string
  name: Text
  /** 声明提供哪些能力：没声明的不进候选，API 也选不上。 */
  provides: readonly AshareCapabilityId[]
  /** 能不能被自动选用（没手动选源时）：true 是声明的能力都行，给清单是只这几项。不写是不能：模拟行情这类只有人指过来才用。 */
  auto?: boolean | readonly AshareCapabilityId[]
  /**
   * 离线数据（本机的文件、本机存的日线）：没有实时。自动选用时排在联网的源后面，只给历史：不拿它接订阅，不顶掉图上已有的，
   * 给不出也不停用它（多半是这只、这一段没有）。through 是给过这张图的数据最后一天（YYYY-MM-DD），不知道是 null。
   */
  offline?: { through(symbol: string, interval: string): string | null }
  /** 这个源里面自己也有几家上游、自动换的：现在这项能力用哪家、为什么。 */
  using?(capability: AshareCapabilityId): { name: Text; choice: Choice } | null
  /** 有全市场快照的报价源可一起接管 cn.snapshot。 */
  snapshot?: { origin: DatasetOrigin; load: (signal: AbortSignal) => Promise<DatasetTable> }
  /** 报价带交易所的时刻，能当委托依据（打板核对、A 股模拟撮合）；不写的，那两处改问内置的公开源。 */
  exchangeTimed?: boolean
  /** 日K、分钟K 能给哪些周期；不写就是那一类的全部（DAILY_INTERVALS、MINUTE_INTERVALS）。 */
  intervals?: readonly string[]
  /**
   * 这项能力现在能不能用：null 是能；否则是原因（文件夹不存在、本机桥连不上、缺 token……），候选里置灰带这个原因，
   * 已经选了它的能力取数时也报这个原因。不写就是总能用。每次问都会调：要快（缓存自己的检测结果）。
   */
  unavailable?(capability: AshareCapabilityId): Reason | null
  /** 就绪状态变了（目录出现了、桥连上了）时通知，让能力声明与设置页刷新；返回取消订阅函数。 */
  watch?(listener: () => void): () => void
  /** 在这个时钟上造取数方法；同一个（provider，时钟）组合层只调一次。 */
  open(clock: ServiceClock): AshareProviderSource
  /** 「重新检测」（#2784，probe.ts）拿哪只品种试取；不写是 PROBE_SAMPLE。 */
  sample?: string
  /** 每项能力的请求口限频（每分钟最多几次）与一次最多几只；不知道的不写，界面写「—」。 */
  limits?: Readonly<Partial<Record<AshareCapabilityId, ProbeLimits>>>
  /** 能力之外这个源还能检测的数据集（内置的龙虎榜）：设置页的检测矩阵里多几行。 */
  probes?: readonly ProbeExtra[]
  /**
   * 这项能力实际从哪家上游取（内置的 A 股公开数据背后是几家网站：日K 走腾讯、财务走东方财富 F10……）：设置页写在源名后面，
   * 让人知道「A 股公开数据」这一项到底在问谁。只写真实在用的；不知道的不写。
   */
  upstream?: Readonly<Partial<Record<AshareCapabilityId, Text>>>
}

/** 请求口的限频：rpm 是每分钟最多几次（由请求口的最小间隔推出），batch 是一次请求最多几只；null 是没有这一项或不知道。 */
export type ProbeLimits = { rpm: number | null; batch: number | null }

/** 能力路由之外的一项检测：取一次，回一句取到了什么（「12 条」）；取不到抛错，错误原文照写。 */
export type ProbeExtra = {
  id: string
  /** 给人看的名字；按配置接的数据源给数据集定义里的英文名（原话），界面按数据集编号换成本地的名字。 */
  label: Text
  limits?: ProbeLimits
  /** 这一项最多等多久；不写是 probe.ts 的 PROBE_TIMEOUT_MS。 */
  timeoutMs?: number
  run(signal: AbortSignal): Promise<Text>
}

/** 请求口的最小间隔换成每分钟最多几次（向下取整：间隔 150 毫秒是 400 次，带抖动的按最小间隔算上限）。 */
export const rpmOfGap = (gapMs: number): number => Math.floor(60_000 / gapMs)

/** 一组会变的 provider（按配置接的行情源，#1615：清单随时会加会减）：变了就通知。 */
export type AshareProviderSet = {
  list(): readonly AshareProvider[]
  watch(listener: () => void): () => void
}

/** 固定的几个 provider，加上（可选的）会变的一组。 */
export function ashareProviderSet(fixed: readonly AshareProvider[], dynamic?: AshareProviderSet): AshareProviderSet {
  return {
    list: () => (dynamic ? [...fixed, ...dynamic.list()] : fixed),
    watch: (listener) => dynamic?.watch(listener) ?? (() => {}),
  }
}

// ---- 存取 ----

/** 存下来的选择：只存和默认不同的；没有的能力就是默认源。 */
export type RoutingChoices = Readonly<Partial<Record<AshareCapabilityId, string>>>

export type RoutingStore = {
  choices(): RoutingChoices
  /** 选定某项能力的源（有单独默认源时也要记下显式选择的公开数据）。写盘失败抛出来，内存里的不变。 */
  set(capability: AshareCapabilityId, source: string): Promise<void>
  watch(listener: () => void): () => void
}

/** 路由文件里一个源 id 最长多长：同 SourceInfo.id 的上限（wire/protocol.ts）。 */
const MAX_SOURCE_ID = 64

function decodeChoices(value: unknown): RoutingChoices {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Partial<Record<AshareCapabilityId, string>> = {}
  for (const [key, source] of Object.entries(value)) {
    if (isAshareCapability(key) && typeof source === 'string' && source.length > 0 && source.length <= MAX_SOURCE_ID)
      out[key] = source
  }
  return out
}

/**
 * 路由存在数据目录的 ashare/routing.json（{ "bars.daily": "tdx-local" }）；没有数据目录就只在内存里（重启回默认）。
 * 启动时同步读一次（几十字节，能力声明第一次被问时就要有）；文件坏了当没有、记一条日志，下次写会覆盖它。写先写临时文件再改名（同 archive.ts）。
 * 不保留兼容层：认不得的键直接丢。
 */
export function createRoutingStore(options: {
  defaults?: RoutingChoices
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}): RoutingStore {
  const folder = options.dataDir ? join(options.dataDir, 'ashare') : null
  const file = folder ? join(folder, 'routing.json') : null
  let current: RoutingChoices = {}
  if (file) {
    try {
      current = decodeChoices(JSON.parse(readFileSync(file, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        options.log?.('A 股数据源的路由文件读不出来，用默认的', error)
    }
  }
  const listeners = new Set<() => void>()
  // 写盘排队：两次快速的选择不会交叉改名。
  let writing: Promise<void> = Promise.resolve()
  return {
    choices: () => current,
    async set(capability, source) {
      const next: Partial<Record<AshareCapabilityId, string>> = { ...current }
      if (source === (options.defaults?.[capability] ?? DEFAULT_ROUTE)) delete next[capability]
      else next[capability] = source
      if (file && folder) {
        const run = writing.then(async () => {
          await mkdir(folder, { recursive: true })
          await writeFile(`${file}.tmp`, JSON.stringify(next))
          await rename(`${file}.tmp`, file)
        })
        writing = run.catch(() => {})
        await run
      }
      current = next
      for (const listener of listeners) listener()
    },
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

// ---- 解析与矩阵 ----

const reason = (code: ReasonCode, text: Message): Reason => ({ code, text })

/** 一项能力现在的生效源：找得到、声明了、就绪的是 provider；否则是原因（不换别的源）。 */
export type Resolved =
  | { ok: true; provider: AshareProvider; effective: string }
  | { ok: false; effective: string; provider: AshareProvider | null; reason: Reason }

export function resolveRoute(
  providers: readonly AshareProvider[],
  choices: RoutingChoices,
  capability: AshareCapabilityId,
): Resolved {
  const effective = choices[capability] ?? DEFAULT_ROUTE
  const provider = providers.find((item) => item.id === effective) ?? null
  if (!provider)
    return {
      ok: false,
      effective,
      provider,
      reason: reason(
        'not_configured',
        /*i18n*/ {
          id: 'service.ashare.route.gone',
          message: '选定的数据源 {source} 不在了',
          values: { source: effective },
        },
      ),
    }
  if (!provider.provides.includes(capability))
    return {
      ok: false,
      effective,
      provider,
      // 别的源没声明这项能力：候选里没有它、API 选不上，库里留着旧选择时才会走到这里。depth5 写 source_unsupported（只是没有盘口，
      // 别的能力照常；#2768 之前内置源没有五档时就是这样），别的写没配好
      reason: reason(
        capability === 'depth5' ? 'source_unsupported' : 'not_configured',
        /*i18n*/ {
          id: 'service.ashare.route.undeclared',
          message: '{source} 不提供{capability}',
          values: { source: provider.name, capability: CAPABILITY_LABELS[capability] },
        },
      ),
    }
  const unavailable = provider.unavailable?.(capability) ?? null
  if (unavailable) return { ok: false, effective, provider, reason: unavailable }
  return { ok: true, provider, effective }
}

/**
 * 自动时按什么顺序用：默认源排第一，后面是声明了能自动选用的，照登记的顺序；没就绪的不在里面。
 * 一家都没就绪时是空的：由 resolveRoute 按默认源报原因。
 */
export function autoOrder(
  providers: readonly AshareProvider[],
  defaults: RoutingChoices,
  capability: AshareCapabilityId,
): AshareProvider[] {
  const preferred = defaults[capability] ?? DEFAULT_ROUTE
  const usable = providers.filter(
    (item) => item.provides.includes(capability) && !(item.unavailable?.(capability) ?? null),
  )
  const chosen = (item: AshareProvider) =>
    item.id === DEFAULT_ROUTE || (Array.isArray(item.auto) ? item.auto.includes(capability) : item.auto === true)
  const rest = usable.filter((item) => item.id !== preferred && chosen(item))
  return [
    ...usable.filter((item) => item.id === preferred),
    ...rest.filter((item) => !item.offline),
    ...rest.filter((item) => item.offline),
  ]
}

/** 自动选用的现状：给界面写状态用（取不到时的原因在 reason 与 lastFetch）。 */
export type AutoState = {
  /** 正在用的那家（内置公开数据写到具体哪家上游）。 */
  using: Text
  why: Choice['why']
  /** 排在前面、停用着的那家什么时候再试；没有是 null。 */
  retryAt: number | null
  /** 这项能力最近一次取到是什么时候（这次启动以来）；没取到过是 null。 */
  lastOkAt: number | null
}

export type RouteCandidate = { id: string; name: Text }

/**
 * 这项能力最近一次真取数的结果（服务这次启动以来，只在内存里）：哪个源、什么时候、成没成，没成的原因。
 * 实时行情、五档是订阅：收到第一份算成，订阅时就报错或推送断开带原因算没成。设置页每行写它（TSP 的矩阵没有这一项）。
 */
export type LastFetch =
  | { source: string; at: number; ok: true }
  | { source: string; at: number; ok: false; error: Text }
export type RouteRow = {
  id: AshareCapabilityId
  label: Message
  default: string
  /** 默认源的名字：内置没有这项能力（五档）时它不在候选里，界面要靠它给「恢复默认」一个选项。 */
  defaultName: Text
  /** 生效源的编号与名字（选定的不在了，名字就是编号）。 */
  effective: string
  effectiveName: Text
  /** 生效源这项能力背后的上游（AshareProvider.upstream）；不知道的没有。 */
  effectiveUpstream?: Text
  /** 生效源现在能不能真提供这项能力；不能时 reason 写为什么。 */
  usable: boolean
  reason?: Reason
  /** 声明了并就绪的。 */
  candidates: RouteCandidate[]
  /** 声明了没就绪的：界面置灰带原因。 */
  pending: (RouteCandidate & { reason: Reason })[]
  /** 最近一次取数；这次启动以来还没取过的没有。 */
  lastFetch?: LastFetch
  /** 自动选用的现状；用户手动选定了源的没有这一项。 */
  auto?: AutoState
}

/** 一次回全部能力：候选、置灰的候选、生效源、usable（同 TSP 的 build_capability_matrix）。 */
export function routingMatrix(
  providers: readonly AshareProvider[],
  choices: RoutingChoices,
  defaults: RoutingChoices = {},
  /** 每项能力现在的生效源；不给就是只看选择与默认。 */
  resolve = (capability: AshareCapabilityId): Resolved =>
    resolveRoute(providers, { ...defaults, ...choices }, capability),
): RouteRow[] {
  return ASHARE_CAPABILITIES.map((id) => {
    const preferred = defaults[id] ?? DEFAULT_ROUTE
    const resolved = resolve(id)
    const candidates: RouteCandidate[] = []
    const pending: RouteRow['pending'] = []
    for (const provider of providers) {
      if (!provider.provides.includes(id)) continue
      const unavailable = provider.unavailable?.(id) ?? null
      if (unavailable) pending.push({ id: provider.id, name: provider.name, reason: unavailable })
      else candidates.push({ id: provider.id, name: provider.name })
    }
    return {
      id,
      label: CAPABILITY_LABELS[id],
      default: preferred,
      defaultName: providers.find((provider) => provider.id === preferred)?.name ?? preferred,
      effective: resolved.effective,
      effectiveName: resolved.ok ? resolved.provider.name : (resolved.provider?.name ?? resolved.effective),
      ...(resolved.provider?.upstream?.[id] ? { effectiveUpstream: resolved.provider.upstream[id] } : {}),
      usable: resolved.ok,
      ...(resolved.ok ? {} : { reason: resolved.reason }),
      candidates,
      pending,
    }
  })
}
