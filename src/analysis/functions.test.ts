// SPDX-License-Identifier: AGPL-3.0-only
import { MOOD_LACK } from '@katanaview/market/cn-pools-derived'
import {
  createSimFeed,
  querySimDataset,
  simBars,
  simDatasetSpecs,
  SIM_INSTRUMENTS,
  subscribeSimQuotes,
  type SimClock,
  querySimCnSignals,
  simCnSignalSpecs,
} from '@katanaview/market/sim'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { FunctionImplementation } from '@a2ui/web_core/catalog'
import { peekValue, type Signal } from '@a2ui/web_core/reactivity'
import { describe, expect, it, vi } from 'vite-plus/test'
import { RATING_BARS, ratingRow, technicalRating, type RatingRow } from './technical-rating'
import type { DataSource } from '../connections/sources/sources'
import { maxDrawdown, simpleReturns, volatility } from './calc'
import { createFetchRegistry } from './fetching'
import { isUnavailable, type Unavailable } from './format'
import { createFunctions, type AnalysisEnv, type QueryResult } from './functions'
import { createThemeCounter } from './theme-link'
import { createRawLog, type RawRecorder } from './raw-log'
import { i18n } from '../i18n/i18n'
import { serverProblem, type Problem, renderProblem } from '../i18n/problem'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { headlineSegments, sentenceReasons } from './headline'
import { HeadlineView } from './views/HeadlineView'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

/** 测试比的是源文：取不到的原因（描述符）换成源文，结构不变。 */
const asSource = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (_key, item) => (isProblemLike(item) ? shown(item) : item)))
const isProblemLike = (value: unknown): value is Problem =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Problem).message === 'string' &&
  typeof (value as Problem).id === 'string'

const SIM1 = SIM_INSTRUMENTS[0]
const SIM2 = SIM_INSTRUMENTS[1]
const NOW = Date.UTC(2026, 9, 8, 3, 0, 15)

/** 手动拨的时钟：advance 往前走并让订阅跑一下。 */
function manualClock() {
  let time = NOW
  const ticks = new Set<() => void>()
  const clock: SimClock = {
    now: () => time,
    every: (_ms, tick) => {
      ticks.add(tick)
      return () => {
        ticks.delete(tick)
      }
    },
  }
  return {
    clock,
    ticks,
    advance: (ms: number) => {
      time += ms
      // 先复制一份：tick 里可能退订。
      for (const tick of Array.from(ticks)) tick()
    },
  }
}

function simEnv(clock: SimClock, link: AnalysisEnv['link'] = () => {}): AnalysisEnv {
  const feed = createSimFeed(clock)
  const source = {
    id: 'sim',
    venues: ['SIM'],
    name: '模拟行情',
    scope: '测试',
    note: '',
    state: 'ready',
    replay: false,
    firstTime: 0,
    feed: () => feed,
    now: clock.now,
    directory: async () => ({ instruments: [], quotes: new Map() }),
    subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes, clock),
  } satisfies DataSource
  return { source: (symbol) => (symbol.endsWith('.SIM') ? source : null), link, dataset: () => null }
}

const byName = (functions: FunctionImplementation[], name: string) => functions.find((fn) => fn.name === name)!
const context = {} as Parameters<FunctionImplementation['execute']>[1]
const run = <T>(fn: FunctionImplementation, args: Record<string, unknown>, abort?: AbortSignal) =>
  fn.execute(args, context, abort) as Signal<T> | T
/** 同步给出的值：普通对象装在 signal 里交给 A2UI（functions.ts 的 asResult，#2874），这里取出来；数、文字原样。 */
const now = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'peek' in value ? peekValue(value as Signal<unknown>) : value
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('取数的平台函数（接模拟市场、固定时钟）', () => {
  it('closes：历史 count 根，跟着实时那一根更新；中止后退订', async () => {
    const { clock, ticks, advance } = manualClock()
    const fns = createFunctions(simEnv(clock))
    const abort = new AbortController()
    const out = run<number[] | undefined>(
      byName(fns, 'closes'),
      { symbol: SIM1.ref, interval: 'M1', count: 30 },
      abort.signal,
    ) as Signal<number[] | undefined>
    expect(peekValue(out)).toBeUndefined()
    await settle()
    const expected = simBars(SIM1, 'M1', { limit: 30, now: NOW }).map((bar) => bar.close)
    expect(peekValue(out)).toEqual(expected)
    expect(ticks.size).toBe(1)

    advance(60_000)
    const next = peekValue(out)!
    expect(next).toHaveLength(30)
    expect(next.at(-1)).toBe(simBars(SIM1, 'M1', { limit: 1, now: NOW + 60_000 })[0].close)
    expect(next[0]).toBe(expected[1])

    abort.abort()
    expect(ticks.size).toBe(0)
  })

  it('closes 往原数里记品种、周期、根数与取到的收盘价（#660）', async () => {
    const { clock } = manualClock()
    const log = createRawLog()
    const fns = createFunctions({ ...simEnv(clock), record: log.record })
    run(byName(fns, 'closes'), { symbol: SIM1.ref, interval: 'M1', count: 5 })
    await settle()
    expect(log.entries()).toEqual([
      {
        id: 1,
        call: 'closes',
        args: { symbol: SIM1.ref, interval: 'M1', count: 5 },
        value: simBars(SIM1, 'M1', { limit: 5, now: NOW }).map((bar) => bar.close),
        dataset: undefined,
      },
    ])
  })

  it('quote：change24h 是小数（行情里的百分数除以 100）', () => {
    const { clock } = manualClock()
    const fns = createFunctions(simEnv(clock))
    let percent = Number.NaN
    subscribeSimQuotes(
      [SIM1.ref],
      (quotes) => {
        percent = quotes.get(SIM1.ref)!.changePercent
      },
      clock,
    )()
    const change = run<number | undefined>(byName(fns, 'quote'), { symbol: SIM1.ref, field: 'change24h' }) as Signal<
      number | undefined
    >
    expect(peekValue(change)).toBeCloseTo(percent / 100, 12)
  })

  it('没连接时值里带原因，不填样本（#442）', async () => {
    const { clock } = manualClock()
    const fns = createFunctions(simEnv(clock))
    const out = run(byName(fns, 'closes'), { symbol: 'BTCUSDT.BINANCE', interval: 'M1', count: 30 }) as Signal<unknown>
    const quote = run(byName(fns, 'quote'), { symbol: 'BTCUSDT.BINANCE', field: 'last' }) as Signal<unknown>
    const stats = run(byName(fns, 'stats'), {
      symbols: ['BTCUSDT.BINANCE'],
      interval: 'M1',
      count: 30,
    }) as Signal<unknown>
    await settle()
    const reason = { unavailable: '没有连接提供 BTCUSDT.BINANCE 的行情' }
    expect(asSource(peekValue(out))).toEqual(reason)
    expect(asSource(peekValue(quote))).toEqual(reason)
    expect(asSource(peekValue(stats))).toEqual(reason)
    // 计算函数把原因原样往下传：读数写的是源头的原因。
    const returns = run(byName(createFunctions(simEnv(clock)), 'returns'), { values: peekValue(out) })
    expect(asSource(returns)).toEqual(reason)
    expect(asSource(run(byName(fns, 'maxDrawdown'), { values: peekValue(out) }))).toEqual(reason)
  })

  it('取 K 线失败：值里是数据源说的原因', async () => {
    const { clock } = manualClock()
    const env = simEnv(clock)
    const source = env.source(SIM1.ref)!
    const failing = {
      ...source,
      feed: () => ({
        ...source.feed(),
        getBars: () => Promise.reject(new WireError('source_error', 'x', { code: 'timeout', text: '上游超时' })),
      }),
    }
    const fns = createFunctions({ ...env, source: () => failing })
    const out = run(byName(fns, 'closes'), { symbol: SIM1.ref, interval: 'M1', count: 30 }) as Signal<unknown>
    await settle()
    expect(asSource(peekValue(out))).toEqual({ unavailable: '上游超时' })
  })

  it('technicalRating：一行，分数与明细跟纯计算对得上；没连接时带原因（#2665）', async () => {
    const { clock } = manualClock()
    const fns = createFunctions(simEnv(clock))
    const out = run<RatingRow[]>(byName(fns, 'technicalRating'), { symbol: SIM1.ref, interval: 'D' }) as Signal<
      RatingRow[]
    >
    const none = run(byName(fns, 'technicalRating'), { symbol: 'X.NOWHERE', interval: 'D' }) as Signal<unknown>
    await settle()
    const rows = peekValue(out)!
    expect(rows).toHaveLength(1)
    const expected = ratingRow(technicalRating(simBars(SIM1, 'D', { limit: RATING_BARS, now: NOW })))
    expect(rows[0]!.score).toBe(expected.score)
    expect(rows[0]!.items.map((item) => item.verdict)).toEqual(expected.items.map((item) => item.verdict))
    expect(rows[0]!.total).toBe(26)
    expect(asSource(peekValue(none))).toEqual({ unavailable: '没有连接提供 X.NOWHERE 的行情' })
  })

  it('stats：一行一个品种，数跟纯计算对得上', async () => {
    const { clock } = manualClock()
    const fns = createFunctions(simEnv(clock))
    const out = run<{ symbol: string; last: number; change: number; volatility: number; maxDrawdown: number }[]>(
      byName(fns, 'stats'),
      { symbols: [SIM1.ref, SIM2.ref, 'X.NOWHERE'], interval: 'H1', count: 48 },
    ) as Signal<{ symbol: string; last: number; change: number; volatility: number; maxDrawdown: number }[]>
    await settle()
    const rows = peekValue(out)!
    expect(rows.map((row) => row.symbol)).toEqual([SIM1.ref, SIM2.ref])
    const closes = simBars(SIM2, 'H1', { limit: 48, now: NOW }).map((bar) => bar.close)
    expect(rows[1].last).toBe(closes.at(-1))
    expect(rows[1].change).toBeCloseTo(closes.at(-1)! / closes[0] - 1, 12)
    expect(rows[1].volatility).toBeCloseTo(volatility(simpleReturns(closes))!, 12)
    expect(rows[1].maxDrawdown).toBeCloseTo(maxDrawdown(closes)!, 12)
  })
})

describe('计算与联动', () => {
  const fns = createFunctions({ source: () => null, link: () => {}, dataset: () => null })

  it('计算函数接纯计算，算不出来是空的', () => {
    expect(run(byName(fns, 'returns'), { values: [100, 110, 99] })).toEqual([0.10000000000000009, -0.09999999999999998])
    expect(run(byName(fns, 'last'), { values: [1, 2, 3] })).toBe(3)
    expect(run(byName(fns, 'change'), { values: [100, 125] })).toBeCloseTo(0.25, 12)
    expect(run(byName(fns, 'maxDrawdown'), { values: [100, 80, 120] })).toBeCloseTo(-0.2, 12)
    expect(run(byName(fns, 'volatility'), { values: [0.1] })).toBeUndefined()
    expect(run(byName(fns, 'correlation'), { a: [1, 2, 3], b: [2, 4, 6] })).toBeCloseTo(1, 12)
    expect(run(byName(fns, 'last'), { values: undefined })).toBeUndefined()
  })

  it('link 要用户点了才调（requiresUserActivation），只给渲染端用', () => {
    const link = vi.fn()
    const linkFn = byName(createFunctions({ source: () => null, link, dataset: () => null }), 'link')
    expect(linkFn.requiresUserActivation).toBe(true)
    expect(linkFn.allowedCallers).toBe('rendererOnly')
    run(linkFn, { symbol: SIM1.ref })
    expect(link).toHaveBeenCalledWith('symbol', SIM1.ref)
    // 板块、交易日走各自的通道；给几个写几个，空的不写。
    link.mockClear()
    run(linkFn, { sector: '机器人', tradeDate: '2026-09-30', symbol: '' })
    expect(link.mock.calls).toEqual([
      ['sector', '机器人'],
      ['tradeDate', '2026-09-30'],
    ])
  })
})

describe('query：按数据集取表（#442）', () => {
  const spec = simDatasetSpecs()[0]
  /** 假的提供方：记下每次请求的参数与中止信号，回什么由 answer 定。 */
  function provider(
    answer: (params: Record<string, unknown>) => Promise<DatasetTable>,
    refresh: DatasetSpec['refresh'] = spec.refresh,
    record?: RawRecorder,
    watchRows?: AnalysisEnv['watchRows'],
    of: DatasetSpec = spec,
  ) {
    const calls: { params: Record<string, unknown>; signal: AbortSignal }[] = []
    const env: AnalysisEnv = {
      source: () => null,
      link: () => {},
      record,
      watchRows,
      dataset: (id) =>
        id === of.id
          ? {
              source: 'service:sim',
              clock: 'live',
              spec: { ...of, refresh },
              query: (_dataset, params, signal) => {
                calls.push({ params, signal })
                return answer(params)
              },
            }
          : null,
    }
    return { calls, fns: createFunctions(env) }
  }
  const clock = { now: () => NOW }

  it('取到表：带字段说明、asOf、来源，百分数换成小数', async () => {
    const { fns } = provider((params) => querySimDataset(clock, spec.id, params))
    const out = run<QueryResult>(byName(fns, 'query'), {
      dataset: spec.id,
      params: { count: 2 },
    }) as Signal<QueryResult>
    expect(peekValue(out)).toBeUndefined()
    await settle()
    const table = await querySimDataset(clock, spec.id, { count: 2 })
    const result = peekValue(out)
    expect(result.name).toBe(spec.name)
    expect(result.asOf).toBe(NOW)
    expect(result.source).toEqual({ provider: 'sim', fallback: false })
    expect(result.fields.find((field) => field.name === 'changePercent')?.unit).toBe('ratio')
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0].changePercent).toBeCloseTo((table.rows[0].changePercent as number) / 100, 12)
    expect(result.rows[0].symbol).toBe(table.rows[0].symbol)
  })

  it('日期参数是空串（绑的日子还没定）：先不取', async () => {
    const { calls, fns } = provider((params) => querySimDataset(clock, spec.id, params))
    const out = run<QueryResult>(byName(fns, 'query'), { dataset: spec.id, params: { date: '' } })
    await settle()
    expect(calls).toHaveLength(0)
    expect(peekValue(out as Signal<QueryResult>)).toBeUndefined()
  })

  it('看板数一格里几只有关：给组件的表原样不动，换了题材不重取（#3124）', async () => {
    const rows = [{ symbol: 'A' }, { symbol: 'B' }] as unknown as DatasetTable['rows']
    const counter = createThemeCounter({ kind: 'stocks', count: spec.id })
    const answer = async () => ({ ...(await querySimDataset(clock, spec.id, { count: 1 })), rows })
    const { calls, fns } = provider(answer, spec.refresh, undefined, counter.open)
    const out = run<QueryResult>(byName(fns, 'query'), { dataset: spec.id, params: {} }) as Signal<QueryResult>
    counter.set({ status: 'ready', name: '芯片', basis: 'today', members: new Set(['A']) })
    await settle()
    expect(peekValue(out).rows.map((row) => row.symbol)).toEqual(['A', 'B'])
    expect(counter.count()).toEqual({ total: 2, kept: 1 })
    counter.set({ status: 'none' })
    expect(calls).toHaveLength(1)
  })

  it('null 的参数当没写：没选交易日（/tradeDate 是 null）时按数据集默认取；空串照传', async () => {
    const { calls, fns } = provider(() => new Promise<DatasetTable>(() => {}))
    run(byName(fns, 'query'), { dataset: spec.id, params: { date: null, count: 1 } })
    await settle()
    expect(calls[0].params).toEqual({ count: 1 })
  })

  it('参数变了：A2UI 中止旧的一次、拿新参数再调，旧请求的信号跟着中止', async () => {
    const { calls, fns } = provider(() => new Promise<DatasetTable>(() => {}))
    const first = new AbortController()
    run(byName(fns, 'query'), { dataset: spec.id, params: { count: 1 } }, first.signal)
    await settle()
    expect(calls).toHaveLength(1)
    first.abort()
    expect(calls[0].signal.aborted).toBe(true)
    const second = new AbortController()
    run(byName(fns, 'query'), { dataset: spec.id, params: { count: 3 } }, second.signal)
    await settle()
    expect(calls.map((call) => call.params)).toEqual([{ count: 1 }, { count: 3 }])
    expect(calls[1].signal.aborted).toBe(false)
  })

  it('取数时在「在取什么」登记表里报数据集名与来源连接名，取完就撤（#1234）', async () => {
    const fetching = createFetchRegistry()
    let finish: (table: DatasetTable) => void = () => {}
    const env: AnalysisEnv = {
      source: () => null,
      link: () => {},
      fetching,
      dataset: (id) =>
        id === spec.id
          ? {
              source: 'service:sim',
              clock: 'live',
              name: '本机服务',
              spec,
              query: () => new Promise<DatasetTable>((resolve) => (finish = resolve)),
            }
          : null,
    }
    run(byName(createFunctions(env), 'query'), { dataset: spec.id })
    await settle()
    expect(fetching.list()).toEqual([{ name: spec.name, source: '本机服务' }])
    finish(await querySimDataset(clock, spec.id, { count: 1 }))
    await settle()
    expect(fetching.list()).toEqual([])
  })

  it('取失败也撤掉登记（#1234）', async () => {
    const fetching = createFetchRegistry()
    const env: AnalysisEnv = {
      source: () => null,
      link: () => {},
      fetching,
      dataset: () => ({ source: 'service:sim', clock: 'live', spec, query: () => Promise.reject(new Error('超时')) }),
    }
    run(byName(createFunctions(env), 'query'), { dataset: spec.id })
    await settle()
    expect(fetching.list()).toEqual([])
  })

  it('同一个数据集的两个查询各记各的：一个取到行、一个返回空，取数状况算有数；有数的那个销毁了才算空（#1804 审查）', async () => {
    const fetching = createFetchRegistry()
    const env: AnalysisEnv = {
      source: () => null,
      link: () => {},
      fetching,
      dataset: () => ({
        source: 'service:sim',
        clock: 'live',
        spec,
        query: async (_id, params) => {
          const table = await querySimDataset(clock, spec.id, { count: 2 })
          return params.empty ? { ...table, rows: [] } : table
        },
      }),
    }
    const fns = createFunctions(env)
    const full = new AbortController()
    run(byName(fns, 'query'), { dataset: spec.id, params: { count: 2 } }, full.signal)
    run(byName(fns, 'query'), { dataset: spec.id, params: { empty: true } })
    await settle()
    expect(fetching.summary()).toMatchObject({ settled: 2, rows: 2 })
    full.abort()
    expect(fetching.summary()).toMatchObject({ settled: 1, rows: 0 })
  })

  it('那天本来就没有、非交易日记成 absent；上游不通、还没出照旧算没取到', async () => {
    const absentOf = async (code: string) => {
      const fetching = createFetchRegistry()
      const error = Object.assign(new Error('x'), { reason: { code, text: '原因' } })
      const env: AnalysisEnv = {
        source: () => null,
        link: () => {},
        fetching,
        dataset: () => ({ source: 'service:sim', clock: 'live', spec, query: () => Promise.reject(error) }),
      }
      run(byName(createFunctions(env), 'query'), { dataset: spec.id })
      await new Promise((resolve) => setTimeout(resolve, 0))
      return fetching.summary().queries[0]!.absent
    }
    expect(await absentOf('source_unsupported')).toBe(true)
    expect(await absentOf('non_trading_day')).toBe(true)
    expect(await absentOf('not_ready')).toBe(false)
    expect(await absentOf('timeout')).toBe(false)
  })

  it('看板看往日、数据集却给了别的日子的：不画，算这天没有，也不写多少秒后重试（#3124）', async () => {
    const answerOf = async (pastDay: string | null, params: Record<string, unknown> = {}) => {
      const fetching = createFetchRegistry()
      const cn = { ...spec, id: 'cn.changes', refresh: { kind: 'interval', seconds: 60 } } as DatasetSpec
      const table = { ...(await querySimDataset(clock, spec.id, { count: 1 })), asOf: Date.parse('2026-12-25T07:00Z') }
      const env: AnalysisEnv = {
        source: () => null,
        link: () => {},
        fetching,
        pastDay,
        dataset: () => ({ source: 'service:sim', clock: 'live', spec: cn, query: () => Promise.resolve(table) }),
      }
      const abort = new AbortController()
      const out = run(byName(createFunctions(env), 'query'), { dataset: 'cn.changes', params }, abort.signal)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const value = peekValue(out as Signal<QueryResult | Unavailable>)
      abort.abort()
      // 原因前面带表名（#2869）：说哪天的那句在第二个占位里。
      const why = isUnavailable(value) ? (value.unavailable.values?.[1] as Problem) : null
      return isUnavailable(value) ? { ...why?.values, absent: value.absent } : value.rows.length
    }
    expect(await answerOf('2026-12-08')).toEqual({ have: '2026-12-25', day: '2026-12-08', absent: true })
    expect(await answerOf('2026-12-08', { date: '2026-12-07' })).toMatchObject({ day: '2026-12-07', absent: true })
    expect(await answerOf('2026-12-25')).toBe(1)
    expect(await answerOf(null)).toBe(1)
  })

  it('建组件时那一遍立刻中止的求值不发请求', async () => {
    const { calls, fns } = provider(() => new Promise<DatasetTable>(() => {}))
    const abort = new AbortController()
    run(byName(fns, 'query'), { dataset: spec.id }, abort.signal)
    abort.abort()
    await settle()
    expect(calls).toHaveLength(0)
  })

  it('定时的按声明的秒数重取，只取一次的不重取；中止后不再取', async () => {
    vi.useFakeTimers()
    try {
      const timed = provider((params) => querySimDataset(clock, spec.id, params))
      const abort = new AbortController()
      run(byName(timed.fns, 'query'), { dataset: spec.id }, abort.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(timed.calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(spec.refresh.kind === 'interval' ? spec.refresh.seconds * 1000 : 0)
      expect(timed.calls).toHaveLength(2)
      abort.abort()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(timed.calls).toHaveLength(2)

      const once = provider((params) => querySimDataset(clock, spec.id, params), { kind: 'once' })
      run(byName(once.fns, 'query'), { dataset: spec.id })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(once.calls).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('这一天本来就没有的：只写原因，不说几秒后重试（#3124）', async () => {
    const { fns } = provider(() =>
      Promise.reject(new WireError('source_error', 'x', { code: 'non_trading_day', text: '2026-10-10 不是交易日' })),
    )
    const out = run<{ unavailable: Problem }>(byName(fns, 'query'), { dataset: spec.id })
    await settle()
    expect(shown(peekValue(out as Signal<{ unavailable: Problem }>).unavailable)).toBe(
      'Simulated movers：2026-10-10 不是交易日',
    )
  })

  it('取不到：值里是原因（带重试的秒数）和字段说明，不是空表', async () => {
    const { fns } = provider(() =>
      Promise.reject(new WireError('source_error', 'x', { code: 'format_changed', text: '上游格式变了' })),
    )
    const out = run<unknown>(byName(fns, 'query'), { dataset: spec.id }) as Signal<{
      unavailable: Problem
      fields: unknown[]
    }>
    await settle()
    expect(shown(peekValue(out).unavailable)).toBe(
      `${spec.name}：上游格式变了，${spec.refresh.kind === 'interval' ? spec.refresh.seconds : 0} 秒后重试`,
    )
    expect(peekValue(out).fields).toHaveLength(spec.fields.length)
  })

  it('服务第一次取还没取完：写进度，几秒后自己再问，取完就出表，不写成取不到（#3124）', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(NOW)
      let ready = false
      const { fns } = provider((params) =>
        ready
          ? querySimDataset(clock, spec.id, params)
          : Promise.reject(
              new WireError('source_error', 'x', {
                code: 'preparing',
                text: '正在取',
                progress: { done: 743, total: 747 },
              }),
            ),
      )
      const abort = new AbortController()
      const out = run<unknown>(byName(fns, 'query'), { dataset: spec.id, params: { count: 2 } }, abort.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(shown(peekValue(out as Signal<{ unavailable: Problem }>).unavailable)).toBe('首次准备中，已取 743/747')
      ready = true
      await vi.advanceTimersByTimeAsync(5000)
      expect(peekValue(out as Signal<QueryResult>).rows).toHaveLength(2)
      abort.abort()
    } finally {
      vi.useRealTimers()
    }
  })

  it('情绪分的总分还在取：先给有的列，几秒后自己再问，取到总分后回到平常的周期', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(NOW)
      let ready = false
      let asked = 0
      const { fns } = provider(
        (params) => {
          asked += 1
          const table = querySimDataset(clock, spec.id, params)
          return table.then((value) =>
            ready ? value : { ...value, source: { ...value.source, incomplete: `${MOOD_LACK.loading}（约两三分钟）` } },
          )
        },
        { kind: 'interval', seconds: 60 },
      )
      const abort = new AbortController()
      const out = run<QueryResult>(byName(fns, 'query'), { dataset: spec.id, params: { count: 2 } }, abort.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(peekValue(out as Signal<QueryResult>).rows).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(5000)
      expect(asked).toBe(2)
      ready = true
      await vi.advanceTimersByTimeAsync(5000)
      expect(asked).toBe(3)
      await vi.advanceTimersByTimeAsync(55_000)
      expect(asked).toBe(3)
      await vi.advanceTimersByTimeAsync(5000)
      expect(asked).toBe(4)
      abort.abort()
    } finally {
      vi.useRealTimers()
    }
  })

  it('涨速取到过之后说还没开盘：撤掉上一交易日的数，不标着停了留着', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(NOW)
      let closed = false
      const speed = simCnSignalSpecs().find((item) => item.id === 'cn.speed')!
      const { fns } = provider(
        () =>
          closed
            ? Promise.reject(new WireError('source_error', 'x', { code: 'not_ready', text: '还没开盘' }))
            : querySimCnSignals(clock, 'cn.speed', {}),
        { kind: 'interval', seconds: 5 },
        undefined,
        undefined,
        speed,
      )
      const abort = new AbortController()
      const out = run<QueryResult>(byName(fns, 'query'), { dataset: 'cn.speed', params: {} }, abort.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(peekValue(out as Signal<QueryResult>).rows.length).toBeGreaterThan(0)
      closed = true
      await vi.advanceTimersByTimeAsync(5000)
      const value = peekValue(out as Signal<QueryResult & { unavailable?: Problem }>)
      expect(shown(value.unavailable!)).toContain('还没开盘')
      expect(value.stale).toBeUndefined()
      expect(value.rows ?? []).toHaveLength(0)
      abort.abort()
    } finally {
      vi.useRealTimers()
    }
  })

  it('取到过、这一次取不到：留着最后一次的表，另写停在什么时候和原因；取回来就清掉（决策记录 0037）', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(NOW)
      let failing = false
      const { fns } = provider((params) =>
        failing
          ? Promise.reject(new WireError('source_error', 'x', { code: 'format_changed', text: '上游格式变了' }))
          : querySimDataset(clock, spec.id, params),
      )
      const abort = new AbortController()
      const out = run<QueryResult>(byName(fns, 'query'), { dataset: spec.id, params: { count: 2 } }, abort.signal)
      await vi.advanceTimersByTimeAsync(0)
      const good = peekValue(out as Signal<QueryResult>)
      expect(good.stale).toBeUndefined()
      expect(good.rows).toHaveLength(2)

      failing = true
      await vi.advanceTimersByTimeAsync(5000)
      const stale = peekValue(out as Signal<QueryResult>)
      expect(stale.rows).toEqual(good.rows)
      // 停住的说明也带表名（#2869）：服务报的名字不在内置名单里，原样用。
      expect(asSource(stale.stale)).toEqual({ at: NOW, reason: `${spec.name}：上游格式变了，5 秒后重试` })

      failing = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(peekValue(out as Signal<QueryResult>).stale).toBeUndefined()
      abort.abort()
    } finally {
      vi.useRealTimers()
    }
  })

  it('定时重取一直失败：结论句里几个数取自同一张表，「秒后重试」只写一次（#2863）', async () => {
    vi.useFakeTimers()
    try {
      const { fns } = provider(() =>
        Promise.reject(new WireError('source_error', 'x', { code: 'timeout', text: '上游超时' })),
      )
      const abort = new AbortController()
      const table = run<unknown>(byName(fns, 'query'), { dataset: spec.id }, abort.signal) as Signal<unknown>
      const seconds = spec.refresh.kind === 'interval' ? spec.refresh.seconds : 0
      // 第一次取加三轮重试，都失败。
      await vi.advanceTimersByTimeAsync(0)
      for (let round = 0; round < 3; round++) await vi.advanceTimersByTimeAsync(seconds * 1000)
      // 「涨 · 平 · 跌」那样：一句话里三个数都从这张表取。
      const value = () => now(run<unknown>(byName(fns, 'field'), { table: peekValue(table), column: 'a' }))
      const html = renderToStaticMarkup(
        createElement(HeadlineView, {
          segments: headlineSegments([
            { value: value(), format: 'number' },
            ' / ',
            { value: value(), format: 'number' },
            ' / ',
            { value: value(), format: 'number' },
          ]),
        }),
      )
      // 数用户看得到的字（原因那一行的 title 是全文，给悬停看，不算）。
      expect(html.replace(/<[^>]*>/g, '').match(/秒后重试/g)).toHaveLength(1)
      expect(html).toContain(`上游超时，${seconds} 秒后重试`)
      abort.abort()
    } finally {
      vi.useRealTimers()
    }
  })

  it('一句话里的数取自两张表、两张都取不到：原因各带各的表名，同一张表只写一次（#2869）', async () => {
    vi.useFakeTimers()
    try {
      // 两张内置的 A 股表：界面名走内置名单（市场宽度、市场情绪），不用服务报的英文名。
      const failing: Record<string, string> = { 'cn.breadth': '连接已断开', 'cn.sentiment': '上游超时' }
      const fns = createFunctions({
        source: () => null,
        link: () => {},
        dataset: (id) =>
          id in failing
            ? {
                source: 'service:sim',
                clock: 'live',
                spec: { ...spec, id, name: `reported ${id}`, refresh: { kind: 'interval', seconds: 5 } },
                query: () => Promise.reject(new WireError('source_error', 'x', { code: 'timeout', text: failing[id] })),
              }
            : null,
      })
      const breadth = run<unknown>(byName(fns, 'query'), { dataset: 'cn.breadth' }) as Signal<unknown>
      const sentiment = run<unknown>(byName(fns, 'query'), { dataset: 'cn.sentiment' }) as Signal<unknown>
      await vi.advanceTimersByTimeAsync(0)
      const value = (table: Signal<unknown>) =>
        peekValue(run<unknown>(byName(fns, 'field'), { table: peekValue(table), column: 'a' }) as Signal<unknown>)
      // 「涨 · 跌 · 情绪」那样：前两个数取自市场宽度，第三个取自市场情绪。
      const segments = headlineSegments([
        { value: value(breadth), format: 'number' },
        ' / ',
        { value: value(breadth), format: 'number' },
        ' / ',
        { value: value(sentiment), format: 'number' },
      ])
      expect(sentenceReasons(segments)).toEqual(['市场宽度：连接已断开，5 秒后重试', '市场情绪：上游超时，5 秒后重试'])
      const text = renderToStaticMarkup(createElement(HeadlineView, { segments })).replace(/<[^>]*>/g, '')
      expect(text.match(/市场宽度：/g)).toHaveLength(1)
      expect(text.match(/市场情绪：/g)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('field 从停住的表里取值：值照旧，带上停住的说明；没停住的原样', () => {
    const { fns } = provider(() => new Promise<DatasetTable>(() => {}))
    const stale = { at: NOW, reason: serverProblem('上游格式变了') }
    const rows = [{ last: 12.5 }]
    expect(run<unknown>(byName(fns, 'field'), { table: { rows }, column: 'last' })).toBe(12.5)
    // 取到了、一行也没有：带上原因，读数不再只剩一个「—」。
    const empty = run<unknown>(byName(fns, 'field'), { table: [], column: 'last' })
    expect(asSource(empty)).toMatchObject({ unavailable: '没有数据' })
    expect(now(run<unknown>(byName(fns, 'field'), { table: { rows, stale }, column: 'last' }))).toEqual({
      stale,
      value: 12.5,
    })
  })

  it('停住的 field 当参数传给别的函数：在参数这一层拆成里面的值，不是对象', () => {
    const linked: string[] = []
    const fns = createFunctions({
      source: () => null,
      link: (_channel, value) => linked.push(value),
      dataset: () => null,
    })
    const stale = { at: NOW, reason: serverProblem('上游格式变了') }
    const held = now(run<unknown>(byName(fns, 'field'), { table: { rows: [{ code: 'BTC' }], stale }, column: 'code' }))
    expect(held).toEqual({ stale, value: 'BTC' })
    run(byName(fns, 'link'), { symbol: held })
    expect(linked).toEqual(['BTC'])
  })

  it('没有连接提供这个数据集：值里写明', () => {
    const { fns } = provider(() => new Promise<DatasetTable>(() => {}))
    const out = run(byName(fns, 'query'), { dataset: 'cn.limitUp' }) as Signal<unknown>
    expect(asSource(peekValue(out))).toEqual({ unavailable: '没有连接提供数据集 cn.limitUp' })
  })

  it('原数记数据集原样返回的表与原单位（百分数不换成小数），中止后删掉那一条（#660）', async () => {
    const log = createRawLog()
    const { fns } = provider((params) => querySimDataset(clock, spec.id, params), spec.refresh, log.record)
    const abort = new AbortController()
    run(byName(fns, 'query'), { dataset: spec.id, params: { count: 2 } }, abort.signal)
    expect(log.entries()).toHaveLength(1)
    expect(log.entries()[0].value).toBeUndefined()
    await settle()
    const table = await querySimDataset(clock, spec.id, { count: 2 })
    const [entry] = log.entries()
    expect(entry.call).toBe('query')
    expect(entry.args).toEqual({ dataset: spec.id, params: { count: 2 } })
    expect(entry.dataset).toEqual({ name: spec.name, fields: spec.fields })
    expect(entry.value).toEqual(table)
    abort.abort()
    expect(log.entries()).toEqual([])
  })

  it('原数里也记取不到的原因：上游报错、没有连接提供（#660）', async () => {
    const log = createRawLog()
    const { fns } = provider(
      () =>
        Promise.reject(new WireError('source_error', 'x', { code: 'non_trading_day', text: '2026-10-10 不是交易日' })),
      { kind: 'once' },
      log.record,
    )
    run(byName(fns, 'query'), { dataset: spec.id })
    run(byName(fns, 'query'), { dataset: 'cn.limitUp' })
    await settle()
    expect(log.entries().map((entry) => shown((entry.value as { unavailable: Problem }).unavailable))).toEqual([
      `${spec.name}：2026-10-10 不是交易日`,
      '没有连接提供数据集 cn.limitUp',
    ])
  })

  it('相同数据集与参数的多个 query 复用一次上游请求，并共享 rows 引用；全部中止时才中止上游（#3739 RC-12）', async () => {
    const { calls, fns } = provider((params) => querySimDataset(clock, spec.id, params))
    const a = new AbortController()
    const b = new AbortController()
    const outA = run<QueryResult>(
      byName(fns, 'query'),
      { dataset: spec.id, params: { count: 2 } },
      a.signal,
    ) as Signal<QueryResult>
    const outB = run<QueryResult>(
      byName(fns, 'query'),
      { dataset: spec.id, params: { count: 2 } },
      b.signal,
    ) as Signal<QueryResult>
    await settle()
    expect(calls).toHaveLength(1)
    expect(peekValue(outA).rows).toBe(peekValue(outB).rows)
    a.abort()
    expect(calls[0].signal.aborted).toBe(false)
    b.abort()
    expect(calls[0].signal.aborted).toBe(true)
  })

  it('sessionStats 收到空 K 线数组时立刻结算结果，不一直停在 undefined 加载态（#3739 RC-12）', async () => {
    const baseFeed = createSimFeed(manualClock().clock)
    const emptySource: DataSource = {
      id: 'empty',
      venues: ['SIM'],
      name: 'empty',
      scope: '测试',
      note: '',
      state: 'ready',
      replay: false,
      now: () => NOW,
      firstTime: NOW - 86_400_000,
      feed: () => ({
        ...baseFeed,
        getBars: async () => [],
      }),
      directory: async () => ({ instruments: [], quotes: new Map() }),
      subscribeQuotes: () => () => {},
    }
    const fns = createFunctions({
      source: () => emptySource,
      link: () => {},
      dataset: () => null,
    })
    const abort = new AbortController()
    const out = run<unknown>(
      byName(fns, 'sessionStats'),
      { symbol: SIM1.ref, interval: 'H1', count: 50 },
      abort.signal,
    ) as Signal<unknown>
    await new Promise((resolve) => setTimeout(resolve, 50))
    const val = peekValue(out)
    expect(isUnavailable(val)).toBe(true)
    abort.abort()
  })
})
