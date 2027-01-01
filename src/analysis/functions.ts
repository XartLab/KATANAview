// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 工具的 description 是写给 Agent 看的说明，不是界面文案，不随界面语言变；取不到的原因在下面都是 msg 描述符（problem.ts），显示时翻、给 Agent 时用源文 */
import { MOOD_LACK } from '@katanaview/market/cn-pools-derived'
import { CN_SPEED } from '@katanaview/market/wire/cn/signals'
import type { Bar } from '@katanaview/chart'
import type { Quote24h } from '@katanaview/market/instruments'
import type { DatasetField, DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { Reason } from '@katanaview/market/wire/protocol'
import { msg } from '@lingui/core/macro'
import { createFunctionImplementation, type FunctionImplementation } from '@a2ui/web_core/catalog'
import { setValue, signal, type Signal } from '@a2ui/web_core/reactivity'
import {
  DynamicNumberSchema,
  DynamicStringListSchema,
  DynamicStringSchema,
  DynamicValueSchema,
} from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import type { DatasetProvider, DataSource } from '../connections/sources/sources'
import { datasetNameMessage } from '../connections/sources/dataset-names'
import { withCalendarWindow } from './calendar-window'
import { displayZone, subscribeDisplayZone } from '../time/current'
import { datasetSource, registerSources, sourcesOf } from './cite-source'
import { preparingText, type FetchOutcome, type FetchRegistry, type Preparing } from './fetching'
import { correlation, logReturns, maxDrawdown, simpleReturns, volatility } from './calc'
import { isStaleValue, isUnavailable, staleOf, unavailable, type Stale, type Unavailable } from './format'
import type { RawEntry, RawRecorder } from './raw-log'
import { rowsOf, type Row, type Table } from './tables'
import { sub, type Problem } from '../i18n/problem'
import { offDay, OffDayError } from './off-day'
import type { OpenRowWatch } from './theme-link'
import { checkSteps } from './transform-steps'
import { sessionStatsRows, type SessionRow } from './pine/session-stats'
import { RATING_BARS, ratingRow, technicalRating, type RatingRow } from './technical-rating'

// 分析组件的平台函数（决策记录 0011）：组件里显示的数只从这里来。
// - 取数的函数返回 signal，跟着行情更新；用传进来的 abortSignal 退订（参数变了、组件删了都会中止）。
//   组件建起来时同一个函数会先被求值一次再被中止（A2UI 校验那一遍），所以开头只建订阅，不做别的事。
// - 还没到时值是 undefined，组件显示「—」；没连接、取不到时值里带原因（format.ts 的 Unavailable，#442），读数与表格照原样写原因。
//   不拿样本数据填（决策记录 0005）。计算函数的输入里有原因就原样往下传，读数写的是源头的原因。
// - 比例一律是小数（0.025 是 2.5%），读数按「百分比」格式显示时再乘 100。
// - 参数用 A2UI 的动态类型：可以写字面量、数据路径（{ '@path': '/symbol' }）或别的函数调用。计算函数的输入都是可选的：
//   上游取数的函数还没到时传进来的是 undefined，A2UI 会拿解析后的参数再校验一遍，必填的会报错。

/** 联动组的通道（#444）：品种是面板实例上的，同组所有面板都跟；板块、交易日是带同步的设置，同组的分析组件跟。 */
export const LINK_CHANNELS = ['symbol', 'sector', 'tradeDate'] as const
export type LinkChannel = (typeof LINK_CHANNELS)[number]

/** 平台函数从宿主拿的东西：品种由哪个数据源供数、联动。面板把它接到连接与联动组上，测试接 sim 包的纯函数模拟市场。 */
export type AnalysisEnv = {
  /** 品种现在由哪个数据源供数；没连接是 null。 */
  source: (symbol: string) => DataSource | null
  /** 联动：把联动组的一个通道（品种、板块、交易日）写成这个值。只在用户点了之后调（requiresUserActivation）。 */
  link: (channel: LinkChannel, value: string) => void
  /** 现在由哪个连接提供这个数据集（#442）；没有是 null。 */
  dataset: (id: string) => DatasetProvider | null
  /** 取数的函数把上游原样给的值记下来，给工具的「原数」一栏（raw-log.ts，决策记录 0037，#660）；不给就不记。 */
  record?: RawRecorder
  /** 看板看的是哪个往日（off-day.ts）；看最近一天、不是看板的不给。给了以后别的日子的 A 股数一律当「这天没有」。 */
  pastDay?: string | null
  /** 看板要数一格里几只票跟选中的题材有关（theme-link.ts，#3124）：query 每次往外给表时报一声。没给就不报。 */
  watchRows?: OpenRowWatch
  /** 来源角标的「打开原表」（#1069）：在旁边开一个只含这张表的分析组件面板，参数是产出这个数的那次 query 的。没给就不画这个动作。 */
  openTable?: OpenTable
  /** 「现在在取什么」（#1234）：query 取数时在这里登记，表格的加载态读它写 caption。surface 建起来时由 AnalysisSurface 配上；没给就不登记。 */
  fetching?: FetchRegistry
  /**
   * 行上除了联动以外能做的事（#2486，照 TradingView 表格行的右键：加自选、建提醒）：宿主给了哪项，行菜单与悬停按钮里就有哪项。
   * 只对联动品种的行有（行上有品种编号）。watchlist 是加进去的那个列表的名字，写在菜单项上。
   */
  rowActions?: SymbolRowActions
  /** 加载超过 10 秒后点「重试」：宿主换 key 整块重建，所有函数重新求值（#1234）。没给表格的加载态就不画重试。 */
  retry?: () => void
  /**
   * 让联动组里的图表换到这个品种、摆到 [from, to] 这一段（#3043「分钟信号」点一条触发跳到那一分钟）：同日志的「在图上看」，
   * 走面板动作 symbol 再 showRange（决策记录 0003）。没进联动组时回原因。只在用户点了之后调。没给就不画这个动作。
   */
  showRange?: (symbol: string, from: number, to: number) => { ok: true } | { ok: false; message: string }
}

export type SymbolRowActions = {
  addToWatchlist?: { list: string; run: (symbol: string) => void }
  newAlert?: (symbol: string) => void
}

/** 打开原表：数据集编号 + 那一次的参数；开不成回原因。 */
export type OpenTable = (
  dataset: string,
  params: Readonly<Record<string, unknown>>,
) => { ok: true } | { ok: false; message: string }

/** query 的结果：数据集的字段说明加上取到的表（百分数已换成小数）。 */
export type QueryResult = DatasetTable & {
  name: string
  fields: readonly DatasetField[]
  /** 定时重取这一次失败了：表还是最后一次取到的，这里写停在什么时候和为什么（决策记录 0037）。 */
  stale?: Stale
}

/** field 的 cite 参数（平台填的键）：数据模型 /cite 下的名字。 */
export const CITE_KEY = /^c\d{1,4}$/

/** 取 K 线时最多要几根：再多就是拿分析组件当数据导出了。 */
export const MAX_BARS = 2000
/**
 * technicalRating 在实时那一根跳动时最多多久重算一次。依据：实测 2026-12-05，Node 里 600 根算一遍 26 项平均约 6 ms（预热 5 次后跑 20 次），
 * 每秒一次占主线程不到 1%；评级是日线、小时线的读数，晚一秒看不出来。
 */
const RATING_THROTTLE_MS = 1000
/** stats 一次最多算几个品种：每个品种一路历史加一路实时订阅。 */
export const MAX_STATS_SYMBOLS = 100

// A2UI 里还没到、算不出来的值就是 undefined（规格的 progressive rendering：组件把它当空的画），
// 它的返回类型表里没有这一档，所以在这两处统一放宽，不在每个函数里各转一次。
const pending = <T>(): Signal<T> => signal<T | undefined>(undefined) as Signal<T>
const absent = <T>(value: T | null | undefined): T => (value ?? undefined) as T
/** 输入里有取不到的原因就原样传下去（返回类型照样放宽）；没有返回 undefined。 */
const reasonIn = <T>(...values: unknown[]): T | undefined => values.find(isUnavailable) as T | undefined

/** 取数失败的原因：线上的错带了原因就用它的话（服务的原话不翻），别的用错误本身的话，都没有就是我们的话。 */
function reasonText(error: unknown): Problem {
  if (error instanceof OffDayError) return error.problem
  if (typeof error === 'object' && error !== null) {
    const reason = (error as { reason?: { text?: unknown } }).reason
    if (typeof reason?.text === 'string' && reason.text) return msg`${reason.text}`
    if (error instanceof Error && error.message) return msg`${error.message}`
  }
  return msg`取数失败，服务没有说原因`
}
/**
 * 本来就没有的原因（wire/protocol.ts 的 Reason.code）：不是取坏了，格头不当故障报。
 * not_ready 不在内：上游不通、这一轮没存上也报它，当成「没有」会藏掉故障。
 */
const ABSENT: ReadonlySet<unknown> = new Set(['source_unsupported', 'non_trading_day'])
const isAbsent = (error: unknown): boolean =>
  ABSENT.has((error as { reason?: { code?: unknown } } | null | undefined)?.reason?.code)
/** 首次准备中隔多久再问（毫秒）：问的是本机服务，它在后台取，不多占上游。 */
const PREPARING_MS = 5000
/** 服务正在第一次取这份数据（Reason.code 是 preparing）：给进度；不是这种原因是 null。 */
function preparingOf(error: unknown): Preparing | null {
  const reason = (error as { reason?: Reason } | null | undefined)?.reason
  if (reason?.code !== 'preparing') return null
  return { done: reason.progress?.done ?? null, total: reason.progress?.total ?? null }
}
const noFeed = (symbol: string) => unavailable(msg`没有连接提供 ${symbol} 的行情`)

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item)) : []
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const clampCount = (value: unknown): number => Math.max(2, Math.min(MAX_BARS, Math.floor(Number(value) || 0)))

/** 历史 count 根，之后跟着实时的那一根更新、新开一根就往后接；每次变了调 onBars。 */
function watchBars(
  source: DataSource,
  symbol: string,
  interval: string,
  count: number,
  abort: AbortSignal | undefined,
  onBars: (bars: readonly Bar[]) => void,
  onError: (reason: Problem) => void,
): void {
  const feed = source.feed()
  const controller = new AbortController()
  abort?.addEventListener('abort', () => controller.abort(), { once: true })
  let bars: Bar[] = []
  feed
    .getBars({ symbol, interval, limit: count, signal: controller.signal })
    .then((history) => {
      if (controller.signal.aborted) return
      bars = history.slice(-count)
      onBars(bars)
      const stop = feed.subscribeBars({ symbol, interval }, (bar) => {
        const last = bars[bars.length - 1]
        if (last && bar.time < last.time) return
        bars = last && bar.time === last.time ? [...bars.slice(0, -1), bar] : [...bars, bar].slice(-count)
        onBars(bars)
      })
      controller.signal.addEventListener('abort', stop, { once: true })
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) onError(reasonText(error))
    })
}

const quoteFields = ['last', 'change24h', 'quoteVolume', 'openInterest', 'fundingRate'] as const
type QuoteField = (typeof quoteFields)[number]
const quoteValue = (quote: Quote24h, field: QuoteField): number | undefined =>
  field === 'change24h' ? quote.changePercent / 100 : quote[field]

const statsRow = (symbol: string, bars: readonly Bar[], periodsPerYear: number | undefined) => {
  const closes = bars.map((bar) => bar.close)
  const last = closes[closes.length - 1]
  return {
    symbol,
    last: last ?? null,
    change: closes.length > 1 && closes[0] > 0 ? last / closes[0] - 1 : null,
    volatility: volatility(simpleReturns(closes), periodsPerYear),
    maxDrawdown: maxDrawdown(closes),
  }
}

/** 单位是 % 的字段（3.66 是 3.66%）换成小数，跟分析组件的约定一致；字段说明的单位跟着改成 ratio。 */
const ratioFields = (fields: readonly DatasetField[]): DatasetField[] =>
  fields.map((field) => (field.unit === '%' ? { ...field, unit: 'ratio' } : field))
function ratioRow(row: DatasetRow, fields: readonly DatasetField[]): DatasetRow {
  const out = { ...row }
  for (const field of fields) {
    const value = out[field.name]
    if (field.unit === '%' && typeof value === 'number') out[field.name] = value / 100
  }
  return out
}

/**
 * field 在表停住时给的是 { stale, value }（读数、标题句要用 stale 写原因）。拿它当参数的计算函数只要里面的值，
 * 在参数解析这一层统一拆开，免得每个函数各拆一次、漏拆的算出 NaN（决策记录 0037）。
 */
const unwrapStale = (args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).map(([key, value]) => [key, isStaleValue(value) ? value.value : value]))

/**
 * A2UI 把函数直接返回的、带 value 或 peek 键的对象当成 signal，只取它的 value（@a2ui/web_core 0.15.0 的 reactivity/signals.js，isSignal 按键认）。
 * field 停住时给的 { stale, value } 因此被拆成光秃秃的数，读数上的停住说明全丢了（#2874）。普通对象一律装进 signal 再交出去。
 */
const asResult = (result: unknown): unknown =>
  typeof result === 'object' && result !== null && Object.getPrototypeOf(result) === Object.prototype
    ? signal(result)
    : result

export function createFunctions(env: AnalysisEnv): FunctionImplementation[] {
  return buildFunctions(env).map((fn) => ({
    ...fn,
    execute: (args, context, abort) => asResult(fn.execute(unwrapStale(args), context, abort)),
  }))
}

function stableKey(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableKey(v)}`).join(',')}}`
}

type SharedQuerySubscriber = {
  deliver: (value: QueryResult | Unavailable, rawValue: unknown) => void
  close: () => void
}

type SharedQueryEntry = {
  subscribers: Set<SharedQuerySubscriber>
  latest: { value: QueryResult | Unavailable; rawValue: unknown } | null
  dispose: () => void
}

function buildFunctions(env: AnalysisEnv): FunctionImplementation[] {
  const sharedQueries = new Map<string, SharedQueryEntry>()
  const transformCache = new WeakMap<readonly Row[], Map<string, Promise<Table>>>()
  /** 开一条原数记录（raw-log.ts），函数中止时删掉；返回往里写值的函数。 */
  const trace = (
    call: string,
    args: Readonly<Record<string, unknown>>,
    abort: AbortSignal | undefined,
    dataset?: RawEntry['dataset'],
  ): ((value: unknown) => void) => {
    const handle = env.record?.(call, args, dataset)
    if (!handle) return () => {}
    abort?.addEventListener('abort', () => handle.close(), { once: true })
    return (value) => handle.set(value)
  }

  const quote = createFunctionImplementation(
    {
      name: 'quote',
      returnType: 'number',
      description:
        '品种的实时行情的一项：last 最新价、change24h 24 小时涨跌（小数）、quoteVolume 24 小时成交额、openInterest 持仓量、fundingRate 资金费率。',
      schema: z.object({ symbol: DynamicStringSchema, field: z.enum(quoteFields) }),
    },
    (args, _context, abort) => {
      const out = pending<number>()
      const symbol = text(args.symbol)
      const source = symbol ? env.source(symbol) : null
      const raw = trace('quote', { symbol, field: args.field }, abort)
      if (source) {
        const stop = source.subscribeQuotes([symbol], (quotes) => {
          const item = quotes.get(symbol)
          const value = item && quoteValue(item, args.field)
          if (value !== undefined) {
            setValue(out, value)
            raw(item)
          }
        })
        abort?.addEventListener('abort', stop, { once: true })
      } else if (symbol) {
        setValue(out, noFeed(symbol) as unknown as number)
        raw(noFeed(symbol))
      }
      return out
    },
  )

  const closes = createFunctionImplementation(
    {
      name: 'closes',
      returnType: 'array',
      description: `品种最近 count 根 K 线的收盘价（旧在前），跟着实时更新。interval 如 M1、M5、H1、H4、D；count 2–${MAX_BARS}。`,
      schema: z.object({ symbol: DynamicStringSchema, interval: DynamicStringSchema, count: DynamicNumberSchema }),
    },
    (args, _context, abort) => {
      const out = pending<number[]>()
      const symbol = text(args.symbol)
      const source = symbol ? env.source(symbol) : null
      const raw = trace('closes', { symbol, interval: text(args.interval), count: clampCount(args.count) }, abort)
      const fail = (reason: Problem) => {
        setValue(out, unavailable(reason) as unknown as number[])
        raw(unavailable(reason))
      }
      if (source)
        watchBars(
          source,
          symbol,
          text(args.interval),
          clampCount(args.count),
          abort,
          (bars) => {
            const values = bars.map((bar) => bar.close)
            setValue(out, values)
            raw(values)
          },
          fail,
        )
      else if (symbol) fail(noFeed(symbol).unavailable)
      return out
    },
  )

  const stats = createFunctionImplementation(
    {
      name: 'stats',
      returnType: 'array',
      description: `一组品种（最多 ${MAX_STATS_SYMBOLS} 个，多的不算）各自最近 count 根 K 线的统计，一行一个品种：symbol、last 最新价、change 区间涨跌（小数）、volatility 每根收益的波动（给了 periodsPerYear 就年化）、maxDrawdown 最大回撤（负的小数）。`,
      schema: z.object({
        symbols: DynamicStringListSchema,
        interval: DynamicStringSchema,
        count: DynamicNumberSchema,
        periodsPerYear: DynamicNumberSchema.optional(),
      }),
    },
    (args, _context, abort) => {
      const out = pending<ReturnType<typeof statsRow>[]>()
      const symbols = (Array.isArray(args.symbols) ? args.symbols.map(text).filter(Boolean) : []).slice(
        0,
        MAX_STATS_SYMBOLS,
      )
      const periods = typeof args.periodsPerYear === 'number' ? args.periodsPerYear : undefined
      const raw = trace(
        'stats',
        { symbols, interval: text(args.interval), count: clampCount(args.count), periodsPerYear: periods ?? null },
        abort,
      )
      const rows = new Map<string, ReturnType<typeof statsRow>>()
      // 取不到的品种不进表；一个都没取到时，值是第一个原因。
      const failed = new Map<string, Problem>()
      const publish = () => {
        if (rows.size > 0) {
          const table = symbols.flatMap((symbol) => rows.get(symbol) ?? [])
          setValue(out, table)
          raw(table)
        } else if (failed.size === symbols.length) {
          const reason = unavailable(failed.values().next().value!)
          setValue(out, reason as unknown as ReturnType<typeof statsRow>[])
          raw(reason)
        }
      }
      for (const symbol of symbols) {
        const source = env.source(symbol)
        if (!source) failed.set(symbol, noFeed(symbol).unavailable)
        else
          watchBars(
            source,
            symbol,
            text(args.interval),
            clampCount(args.count),
            abort,
            (bars) => {
              rows.set(symbol, statsRow(symbol, bars, periods))
              publish()
            },
            (reason) => {
              failed.set(symbol, reason)
              publish()
            },
          )
      }
      if (symbols.length > 0) publish()
      return out
    },
  )

  const sessionStats = createFunctionImplementation(
    {
      name: 'sessionStats',
      returnType: 'array',
      description:
        '一个品种最近 count 根 K 线（要小时线或日线）覆盖的交易日里，六个问题各发生了多少次，一行一个问题：question 问题、n 样本天数、hits 命中天数、rate 命中率（小数）、low 与 high 是 95% 区间、older 与 newer 是样本较早一半与较晚一半各自的命中率（某一半不足 10 天是空）、note 说明或没有答案的原因。这是历史频率，不是预测。一天按 UTC 日历日分。',
      schema: z.object({ symbol: DynamicStringSchema, interval: DynamicStringSchema, count: DynamicNumberSchema }),
    },
    (args, _context, abort) => {
      const out = pending<SessionRow[]>()
      const symbol = text(args.symbol)
      const interval = text(args.interval)
      const count = clampCount(args.count)
      const source = symbol ? env.source(symbol) : null
      const raw = trace('sessionStats', { symbol, interval, count }, abort)
      if (source) {
        // 只在 K 线整段变了（新开一根、历史到了）时重算；实时那一根在跳不重算，免得按行情频率反复发 Worker。
        // 初始为 null：首次拿到空数组 [] 时 next 为 ''，仍须算一遍以结束加载态（#3739 RC-12）。
        let key: string | null = null
        let running = false
        let queued: readonly Bar[] | null = null
        const compute = (bars: readonly Bar[]) => {
          if (bars.length === 0) {
            const empty = unavailable(msg`还没有 K 线`, undefined, true)
            setValue(out, empty as unknown as SessionRow[])
            raw(empty)
            return
          }
          running = true
          void sessionStatsRows(bars)
            .then((rows) => {
              if (abort?.aborted) return
              setValue(out, rows)
              raw(rows)
            })
            .catch((error: unknown) => {
              if (abort?.aborted) return
              const reason = unavailable(reasonText(error))
              setValue(out, reason as unknown as SessionRow[])
              raw(reason)
            })
            .finally(() => {
              running = false
              const next = queued
              queued = null
              if (next && !abort?.aborted) compute(next)
            })
        }
        watchBars(
          source,
          symbol,
          interval,
          count,
          abort,
          (bars) => {
            const last = bars[bars.length - 1]
            const next = last ? `${bars.length}:${bars[0].time}:${last.time}` : ''
            if (next === key) return
            key = next
            if (running) queued = bars
            else compute(bars)
          },
          (reason) => {
            const failed = unavailable(reason)
            setValue(out, failed as unknown as SessionRow[])
            raw(failed)
          },
        )
      } else if (symbol) {
        const reason = noFeed(symbol)
        setValue(out, reason as unknown as SessionRow[])
        raw(reason)
      }
      return out
    },
  )

  const rating = createFunctionImplementation(
    {
      name: 'technicalRating',
      returnType: 'array',
      description:
        '品种的技术评级（TradingView 口径），一行：score、maScore、oscScore（−1 到 1）及各组 buy、neutral、sell、used、total，items 每项明细。interval 取 H1、D、W。',
      schema: z.object({ symbol: DynamicStringSchema, interval: DynamicStringSchema }),
    },
    (args, _context, abort) => {
      const out = pending<RatingRow[]>()
      const symbol = text(args.symbol)
      const interval = text(args.interval) || 'D'
      const source = symbol ? env.source(symbol) : null
      const raw = trace('technicalRating', { symbol, interval }, abort)
      if (source) {
        // 实时那一根在跳时最多每 RATING_THROTTLE_MS 重算一次；新开一根、历史到了立刻算。
        let timer: ReturnType<typeof setTimeout> | undefined
        let latest: readonly Bar[] = []
        let shape = ''
        const publish = () => {
          timer = undefined
          if (abort?.aborted) return
          const rows = [ratingRow(technicalRating(latest))]
          setValue(out, rows)
          raw(rows)
        }
        abort?.addEventListener('abort', () => clearTimeout(timer), { once: true })
        watchBars(
          source,
          symbol,
          interval,
          RATING_BARS,
          abort,
          (bars) => {
            latest = bars
            const last = bars[bars.length - 1]
            const next = last ? `${bars.length}:${last.time}` : ''
            if (next !== shape) {
              shape = next
              clearTimeout(timer)
              publish()
            } else timer ??= setTimeout(publish, RATING_THROTTLE_MS)
          },
          (reason) => {
            const failed = unavailable(reason)
            setValue(out, failed as unknown as RatingRow[])
            raw(failed)
          },
        )
      } else if (symbol) {
        const reason = noFeed(symbol)
        setValue(out, reason as unknown as RatingRow[])
        raw(reason)
      }
      return out
    },
  )

  const returns = createFunctionImplementation(
    {
      name: 'returns',
      returnType: 'array',
      description: '价格序列的逐期收益（小数）。kind：simple 简单收益（默认）、log 对数收益。',
      schema: z.object({ values: DynamicValueSchema.optional(), kind: z.enum(['simple', 'log']).optional() }),
    },
    (args) =>
      reasonIn<number[]>(args.values) ?? (args.kind === 'log' ? logReturns : simpleReturns)(numbers(args.values)),
  )

  const vol = createFunctionImplementation(
    {
      name: 'volatility',
      returnType: 'number',
      description: '收益序列的样本标准差；给了 periodsPerYear（一年有几期）就年化。',
      schema: z.object({ values: DynamicValueSchema.optional(), periodsPerYear: DynamicNumberSchema.optional() }),
    },
    (args) =>
      reasonIn<number>(args.values) ??
      absent(
        volatility(numbers(args.values), typeof args.periodsPerYear === 'number' ? args.periodsPerYear : undefined),
      ),
  )

  const drawdown = createFunctionImplementation(
    {
      name: 'maxDrawdown',
      returnType: 'number',
      description: '价格序列的最大回撤（负的小数，−0.2 是从高点跌了 20%）。',
      schema: z.object({ values: DynamicValueSchema.optional() }),
    },
    (args) => reasonIn<number>(args.values) ?? absent(maxDrawdown(numbers(args.values))),
  )

  const corr = createFunctionImplementation(
    {
      name: 'correlation',
      returnType: 'number',
      description: '两列数的皮尔逊相关（按末尾对齐）。比较两个品种时传它们的收益，不传价格。',
      schema: z.object({ a: DynamicValueSchema.optional(), b: DynamicValueSchema.optional() }),
    },
    (args) => reasonIn<number>(args.a, args.b) ?? absent(correlation(numbers(args.a), numbers(args.b))),
  )

  const last = createFunctionImplementation(
    {
      name: 'last',
      returnType: 'number',
      description: '序列的最后一个数。',
      schema: z.object({ values: DynamicValueSchema.optional() }),
    },
    (args) => reasonIn<number>(args.values) ?? absent(numbers(args.values).at(-1)),
  )

  const change = createFunctionImplementation(
    {
      name: 'change',
      returnType: 'number',
      description: '序列从第一个到最后一个的涨跌（小数）。',
      schema: z.object({ values: DynamicValueSchema.optional() }),
    },
    (args) => {
      const reason = reasonIn<number>(args.values)
      if (reason !== undefined) return reason
      const values = numbers(args.values)
      return absent(values.length > 1 && values[0] > 0 ? values[values.length - 1] / values[0] - 1 : null)
    },
  )

  const query = createFunctionImplementation(
    {
      name: 'query',
      returnType: 'object',
      description:
        '按数据集取一张表（本机服务登记的，如 cn.limitUp 涨停池），给 Table 的 rows 用：带字段说明 fields、数据描述的时刻 asOf、拿得到的时刻 availableAt、实际来源 source 和行 rows。params 照数据集的参数写（如 { "date": "2026-10-22" }，或绑面板的交易日 { "date": { "@path": "/tradeDate" } }），不写或 null 是默认的。定时刷新的数据集按它声明的秒数重取。单位是 % 的列换成小数（3.66% 是 0.0366）。',
      schema: z.object({ dataset: DynamicStringSchema, params: DynamicValueSchema.optional() }),
    },
    (args, _context, abort) => {
      const out = pending<QueryResult | Unavailable>()
      const dataset = text(args.dataset)
      const found = dataset ? env.dataset(dataset) : null
      const provider = found && withCalendarWindow(dataset, found, displayZone, Date.now)
      // 值是 null 的参数当没写：交易日绑 /tradeDate，没选时是 null，数据集按它的默认（最近一个交易日）取。
      const params = Object.fromEntries(
        Object.entries(
          typeof args.params === 'object' && args.params !== null && !Array.isArray(args.params) ? args.params : {},
        ).filter(([, value]) => value !== null),
      )
      // 日期是空串：绑的日子还没定（竞价评分的基准日等竞价榜到了才知道），先不取。
      if (params.date === '') return out
      if (!provider) {
        if (dataset) {
          const reason = unavailable(msg`没有连接提供数据集 ${dataset}`)
          setValue(out, reason)
          trace('query', { dataset, params }, abort)(reason)
        }
        return out
      }
      const { spec } = provider
      // 原数记数据集原样返回的表与原单位（百分数不换成小数）。
      const raw = trace('query', { dataset, params }, abort, { name: spec.name, fields: spec.fields })
      const watch = env.watchRows?.(dataset)
      const subscriber: SharedQuerySubscriber = {
        deliver(value, rawValue) {
          if (abort?.aborted) return
          if (!isUnavailable(value)) watch?.rows(value.rows)
          setValue(out, value)
          raw(rawValue)
        },
        close() {
          watch?.close()
        },
      }
      // 同一面板内多个组件共用同一张 query 时合用一次上游请求与同一份 rows 引用，避免重复取数和下游重复 transform（#3739 RC-12）。
      const cacheKey = `${dataset}\0${found!.source}\0${provider.name ?? ''}\0${env.pastDay ?? ''}\0${stableKey(params)}`
      let shared = sharedQueries.get(cacheKey)
      if (!shared) {
        const fields = ratioFields(spec.fields)
        const seconds = spec.refresh.kind === 'interval' ? spec.refresh.seconds : null
        const controller = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        /** 最后一次取到的结果和取到的时刻：之后重取失败时留着它，不换成空白（决策记录 0037）。 */
        let last: { result: QueryResult; at: number } | null = null
        /** 这个查询在取数登记表里的身份：定时重取沿用它，销毁时撤掉它的结果（fetching.ts）。 */
        const key = {}
        const subscribers = new Set<SharedQuerySubscriber>()
        const publish = (value: QueryResult | Unavailable, rawValue: unknown) => {
          entry.latest = { value, rawValue }
          for (const item of subscribers) item.deliver(value, rawValue)
        }
        const again = (wait?: number) => {
          if (seconds !== null && !controller.signal.aborted) timer = setTimeout(load, wait ?? seconds * 1000)
        }
        function load() {
          if (controller.signal.aborted || subscribers.size === 0) return
          const registered = env.fetching?.begin(
            { name: spec.name, source: provider!.name ?? null },
            {
              key,
              dataset,
              periodMs: seconds === null ? null : seconds * 1000,
              ask: () => provider!.query(dataset, params, new AbortController().signal),
            },
          )
          // 查询销毁之后才回来的结果不报：它已经从登记表撤掉了，不能再算进去。
          const done = (outcome: FetchOutcome) => registered?.(controller.signal.aborted ? undefined : outcome)
          provider!
            .query(dataset, params, controller.signal)
            .then((table) => {
              const off = offDay(dataset, params, table, env.pastDay ?? null)
              if (off) throw new OffDayError(off)
              // 结果报给登记表（取到几行）：看板的格子据此分「返回为空」与有数（fetching.ts）。
              done({
                rows: table.rows.length,
                asOf: table.asOf,
                origin: {
                  provider: table.source.provider,
                  fallback: table.source.fallback ? table.source.difference : null,
                  incomplete: table.source.incomplete ?? null,
                },
              })
              if (controller.signal.aborted) return
              // 来源登记在这一次的 rows 上，field 取数时读它：角标写的就是产出这个数的这一次（cite-source.ts）。
              const rows = registerSources(
                table.rows.map((row) => ratioRow(row, spec.fields)),
                [datasetSource(spec, table, params)],
              )
              const result: QueryResult = { ...table, name: spec.name, fields, rows }
              last = { result, at: Date.now() }
              publish(result, table)
              // 服务刚起来，全市场行情还在取，总分先空着：跟「准备中」一样隔几秒再问，不等满一个周期。
              again(table.source.incomplete?.includes(MOOD_LACK.loading) ? PREPARING_MS : undefined)
            })
            .catch((error: unknown) => {
              const preparing = preparingOf(error)
              if (preparing) {
                done({ rows: last?.result.rows.length ?? 0, preparing })
                if (controller.signal.aborted) return
                if (!last) {
                  const value = unavailable(preparingText(preparing), fields)
                  publish(value, value)
                }
                timer = setTimeout(load, PREPARING_MS)
                return
              }
              const reason = reasonText(error)
              // 涨速说还没开盘：手里那份是上一个交易日的，撤掉，不能标着「停了」摆在今天。
              if (dataset === CN_SPEED.id && (error as { reason?: Reason }).reason?.code === 'not_ready') last = null
              // 出错也报给登记表：留着的旧数算取到过（停住的表照常有数），没有旧数就是「报错」；预期的限制（没有这一天）另记，看板画中性空态。
              done(
                last
                  ? { rows: last.result.rows.length, error: reason, absent: isAbsent(error), asOf: last.result.asOf }
                  : { rows: 0, error: reason, absent: isAbsent(error) },
              )
              if (controller.signal.aborted) return
              // 原因前带数据集名：一组读数取自几张表时，各条原因分得清是哪张表的（#2869）。
              const named = msg`${sub(datasetNameMessage(dataset, spec.name))}：${sub(reason)}`
              const text: Problem =
                seconds === null || isAbsent(error) ? named : msg`${sub(named)}，${seconds} 秒后重试`
              const value = last
                ? { ...last.result, stale: { at: last.at, reason: text } }
                : unavailable(text, fields, isAbsent(error))
              publish(value, value)
              again()
            })
        }
        // 经济日历按显示时区裁范围（calendar-window.ts）：时区换了就按新的重取。
        const unfollow =
          provider !== found
            ? subscribeDisplayZone(() => {
                if (controller.signal.aborted) return
                clearTimeout(timer)
                load()
              })
            : undefined
        const entry: SharedQueryEntry = {
          subscribers,
          latest: null,
          dispose() {
            if (sharedQueries.get(cacheKey) === entry) sharedQueries.delete(cacheKey)
            unfollow?.()
            clearTimeout(timer)
            controller.abort()
            env.fetching?.forget(key)
          },
        }
        sharedQueries.set(cacheKey, entry)
        shared = entry
        // 建组件时 A2UI 先求值一遍再中止（见文件头）：等到下一个微任务还没中止才发请求，免得白占上游的限频。
        queueMicrotask(() => {
          if (!controller.signal.aborted && entry.subscribers.size > 0) load()
        })
      }
      if (!abort?.aborted) {
        shared.subscribers.add(subscriber)
        if (shared.latest) subscriber.deliver(shared.latest.value, shared.latest.rawValue)
      }
      abort?.addEventListener(
        'abort',
        () => {
          subscriber.close()
          shared!.subscribers.delete(subscriber)
          if (shared!.subscribers.size === 0) shared!.dispose()
        },
        { once: true },
      )
      return out
    },
  )

  const transform = createFunctionImplementation(
    {
      name: 'transform',
      returnType: 'object',
      description:
        '表进表出的变换：input 是别的函数的输出（query 的表、stats 的行，或 closes 这样的一列数——转成 { i, value } 行）；steps 是 Vega-Lite 的 transform 数组，只许 filter、calculate、aggregate、window、bin、timeUnit、fold、pivot。表达式写 datum.列名，只许数学、字符串、日期函数和 if。params 写 { "@path": "/params" }，表达式里按名字用输入控件的值。结果给 Table、Plot、field 用。',
      schema: z.object({
        input: DynamicValueSchema.optional(),
        steps: DynamicValueSchema.optional(),
        params: DynamicValueSchema.optional(),
      }),
    },
    (args, _context, abort) => {
      const out = pending<Table | Unavailable>()
      const rows = rowsOf(args.input)
      if (rows === undefined) return out
      if (isUnavailable(rows)) {
        setValue(out, rows)
        return out
      }
      const problems = checkSteps(args.steps, '/steps')
      if (problems.length > 0) {
        setValue(out, unavailable(msg`变换步骤不合规：${sub(problems[0])}`))
        return out
      }
      // 建组件时 A2UI 先求值一遍再中止（见文件头）：等一个微任务，没中止才跑。
      queueMicrotask(() => {
        if (abort?.aborted) return
        const transformKey = `${stableKey(args.steps)}\0${stableKey(args.params)}`
        let byRows = transformCache.get(rows)
        if (!byRows) {
          byRows = new Map()
          transformCache.set(rows, byRows)
        }
        let pendingTable = byRows.get(transformKey)
        if (!pendingTable) {
          pendingTable = import('./vega/run-transform').then(({ runTransform }) =>
            runTransform(rows, args.steps as unknown[], args.params),
          )
          byRows.set(transformKey, pendingTable)
          pendingTable.catch(() => {
            if (byRows!.get(transformKey) === pendingTable) byRows!.delete(transformKey)
          })
        }
        pendingTable
          .then((table) => {
            if (abort?.aborted) return
            const sources = sourcesOf(args.input)
            if (sources.length > 0) registerSources(table.rows, sources)
            // 输入表是停住的：变换出的表也带着同一份说明，下游的表格与读数才知道数是旧的（决策记录 0037）。
            const stale = staleOf(args.input)
            // 输入表的数据集编号带下去（#2194）：表里的钟点属于哪个交易所的时区、金额写不写万 / 亿（cn.*）都按它认，变换不改这两件事。
            const dataset = (args.input as { dataset?: unknown } | null)?.dataset
            setValue(out, {
              ...table,
              ...(stale ? { stale } : {}),
              ...(typeof dataset === 'string' ? { dataset } : {}),
            } as Table)
          })
          .catch((error: unknown) => {
            if (!abort?.aborted) setValue(out, unavailable(msg`变换失败：${sub(reasonText(error))}`))
          })
      })
      return out
    },
  )

  const field = createFunctionImplementation(
    {
      name: 'field',
      returnType: 'any',
      description:
        '从一张表里取一个值（数或文字），给 Readout、Headline 用：table 是 transform、query 等给出的表，column 是列名，row 是第几行（从 0 起，负数从末尾数，默认 0）。',
      schema: z.object({
        table: DynamicValueSchema.optional(),
        column: DynamicStringSchema,
        row: DynamicNumberSchema.optional(),
        cite: z.string().regex(CITE_KEY).optional().describe('平台自己填（Readout、Headline 写了 cite 时），不要写'),
      }),
    },
    (args, context) => {
      const rows = rowsOf(args.table)
      // 来源和这个值同一次算出：从同一张表读，写进 /cite/<键> 给 Headline、Readout 的角标读（cite-source.ts）。
      if (args.cite !== undefined)
        context.set(`/cite/${args.cite}`, rows === undefined || isUnavailable(rows) ? null : sourcesOf(rows))
      if (rows === undefined || isUnavailable(rows)) return absent(rows as unknown as number | undefined)
      // 取到了、一行也没有：说出来，不然读数与结论句只剩一个「—」。
      if (Array.isArray(rows) && rows.length === 0) return unavailable(msg`没有数据`)
      const index = typeof args.row === 'number' && Number.isInteger(args.row) ? args.row : 0
      const value = rows.at(index)?.[text(args.column)]
      const found = typeof value === 'number' || typeof value === 'string' ? value : null
      // 表是停住的（最后一次的结果）：值照旧给，另带停在什么时候和原因，读数只在这一个读数上写（决策记录 0037）。
      const stale = staleOf(args.table)
      return absent(stale && found !== null ? ({ stale, value: found } as unknown as number) : found)
    },
  )

  const link = createFunctionImplementation(
    {
      name: 'link',
      returnType: 'void',
      description:
        '让同一联动组换到这个品种、板块或交易日（按钮、表格行的动作用）：symbol 换品种，sector 换板块，tradeDate 换交易日（YYYY-MM-DD）；给几个换几个。',
      schema: z.object({
        symbol: DynamicStringSchema.optional(),
        sector: DynamicStringSchema.optional(),
        tradeDate: DynamicStringSchema.optional(),
      }),
      allowedCallers: 'rendererOnly',
      requiresUserActivation: true,
    },
    (args) => {
      for (const channel of LINK_CHANNELS) {
        const value = text(args[channel])
        if (value) env.link(channel, value)
      }
    },
  )

  return [
    quote,
    closes,
    stats,
    sessionStats,
    rating,
    query,
    returns,
    vol,
    drawdown,
    corr,
    last,
    change,
    transform,
    field,
    link,
  ]
}
