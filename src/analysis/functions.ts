// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Quote24h } from '@katanaview/market'
import { createFunctionImplementation, type FunctionImplementation } from '@a2ui/web_core/catalog'
import { setValue, signal, type Signal } from '@a2ui/web_core/reactivity'
import {
  DynamicNumberSchema,
  DynamicStringListSchema,
  DynamicStringSchema,
  DynamicValueSchema,
} from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import type { DataSource } from '../connections/sources'
import { correlation, logReturns, maxDrawdown, simpleReturns, volatility } from './calc'

// 分析组件的平台函数（决策记录 0011）：组件里显示的数只从这里来。
// - 取数的函数返回 signal，跟着行情更新；用传进来的 abortSignal 退订（参数变了、组件删了都会中止）。
//   组件建起来时同一个函数会先被求值一次再被中止（A2UI 校验那一遍），所以开头只建订阅，不做别的事。
// - 没连接、取不到时值是 undefined，组件显示「—」；不拿样本数据填（决策记录 0005）。
// - 比例一律是小数（0.025 是 2.5%），读数按「百分比」格式显示时再乘 100。
// - 参数用 A2UI 的动态类型：可以写字面量、数据路径（{ path: '/symbol' }）或别的函数调用。计算函数的输入都是可选的：
//   上游取数的函数还没到时传进来的是 undefined，A2UI 会拿解析后的参数再校验一遍，必填的会报错。

/** 平台函数从宿主拿的东西：品种由哪个数据源供数、联动。面板把它接到连接与联动组上，测试接 sim 包的纯函数模拟市场。 */
export type AnalysisEnv = {
  /** 品种现在由哪个数据源供数；没连接是 null。 */
  source: (symbol: string) => DataSource | null
  /** 联动：同组的面板换到这个品种。只在用户点了之后调（requiresUserActivation）。 */
  link: (symbol: string) => void
}

/** 取 K 线时最多要几根：再多就是拿分析组件当数据导出了。 */
export const MAX_BARS = 2000
/** stats 一次最多算几个品种：每个品种一路历史加一路实时订阅。 */
export const MAX_STATS_SYMBOLS = 100

// A2UI 里还没到、算不出来的值就是 undefined（规格的 progressive rendering：组件把它当空的画），
// 它的返回类型表里没有这一档，所以在这两处统一放宽，不在每个函数里各转一次。
const pending = <T>(): Signal<T> => signal<T | undefined>(undefined) as Signal<T>
const absent = <T>(value: T | null | undefined): T => (value ?? undefined) as T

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
    .catch(() => {
      /* 中止或取不到：值留空，组件显示「—」 */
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

export function createFunctions(env: AnalysisEnv): FunctionImplementation[] {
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
      if (source) {
        const stop = source.subscribeQuotes([symbol], (quotes) => {
          const item = quotes.get(symbol)
          const value = item && quoteValue(item, args.field)
          if (value !== undefined) setValue(out, value)
        })
        abort?.addEventListener('abort', stop, { once: true })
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
      if (source)
        watchBars(source, symbol, text(args.interval), clampCount(args.count), abort, (bars) =>
          setValue(
            out,
            bars.map((bar) => bar.close),
          ),
        )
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
      const rows = new Map<string, ReturnType<typeof statsRow>>()
      const publish = () =>
        setValue(
          out,
          symbols.flatMap((symbol) => rows.get(symbol) ?? []),
        )
      for (const symbol of symbols) {
        const source = env.source(symbol)
        if (source)
          watchBars(source, symbol, text(args.interval), clampCount(args.count), abort, (bars) => {
            rows.set(symbol, statsRow(symbol, bars, periods))
            publish()
          })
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
    (args) => (args.kind === 'log' ? logReturns : simpleReturns)(numbers(args.values)),
  )

  const vol = createFunctionImplementation(
    {
      name: 'volatility',
      returnType: 'number',
      description: '收益序列的样本标准差；给了 periodsPerYear（一年有几期）就年化。',
      schema: z.object({ values: DynamicValueSchema.optional(), periodsPerYear: DynamicNumberSchema.optional() }),
    },
    (args) =>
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
    (args) => absent(maxDrawdown(numbers(args.values))),
  )

  const corr = createFunctionImplementation(
    {
      name: 'correlation',
      returnType: 'number',
      description: '两列数的皮尔逊相关（按末尾对齐）。比较两个品种时传它们的收益，不传价格。',
      schema: z.object({ a: DynamicValueSchema.optional(), b: DynamicValueSchema.optional() }),
    },
    (args) => absent(correlation(numbers(args.a), numbers(args.b))),
  )

  const last = createFunctionImplementation(
    {
      name: 'last',
      returnType: 'number',
      description: '序列的最后一个数。',
      schema: z.object({ values: DynamicValueSchema.optional() }),
    },
    (args) => absent(numbers(args.values).at(-1)),
  )

  const change = createFunctionImplementation(
    {
      name: 'change',
      returnType: 'number',
      description: '序列从第一个到最后一个的涨跌（小数）。',
      schema: z.object({ values: DynamicValueSchema.optional() }),
    },
    (args) => {
      const values = numbers(args.values)
      return absent(values.length > 1 && values[0] > 0 ? values[values.length - 1] / values[0] - 1 : null)
    },
  )

  const link = createFunctionImplementation(
    {
      name: 'link',
      returnType: 'void',
      description: '让同一联动组的面板换到这个品种（按钮、表格行的动作用）。',
      schema: z.object({ symbol: DynamicStringSchema }),
      allowedCallers: 'rendererOnly',
      requiresUserActivation: true,
    },
    (args) => {
      const symbol = text(args.symbol)
      if (symbol) env.link(symbol)
    },
  )

  return [quote, closes, stats, returns, vol, drawdown, corr, last, change, link]
}
