// SPDX-License-Identifier: AGPL-3.0-only
import { createSimFeed, simBars, SIM_INSTRUMENTS, subscribeSimQuotes, type SimClock } from '@katanaview/market/sim'
import type { FunctionImplementation } from '@a2ui/web_core/catalog'
import { peekValue, type Signal } from '@a2ui/web_core/reactivity'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { DataSource } from '../connections/sources'
import { maxDrawdown, simpleReturns, volatility } from './calc'
import { createFunctions, type AnalysisEnv } from './functions'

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

function simEnv(clock: SimClock, link: (symbol: string) => void = () => {}): AnalysisEnv {
  const feed = createSimFeed(clock)
  const source = {
    id: 'sim',
    venues: ['sim'],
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
  return { source: (symbol) => (symbol.endsWith('@sim') ? source : null), link }
}

const byName = (functions: FunctionImplementation[], name: string) => functions.find((fn) => fn.name === name)!
const context = {} as Parameters<FunctionImplementation['execute']>[1]
const run = <T>(fn: FunctionImplementation, args: Record<string, unknown>, abort?: AbortSignal) =>
  fn.execute(args, context, abort) as Signal<T> | T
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

  it('没连接时值是空的，不填样本', async () => {
    const { clock } = manualClock()
    const fns = createFunctions(simEnv(clock))
    const out = run(byName(fns, 'closes'), { symbol: 'BTCUSDT@binance', interval: 'M1', count: 30 }) as Signal<unknown>
    const quote = run(byName(fns, 'quote'), { symbol: 'BTCUSDT@binance', field: 'last' }) as Signal<unknown>
    await settle()
    expect(peekValue(out)).toBeUndefined()
    expect(peekValue(quote)).toBeUndefined()
  })

  it('stats：一行一个品种，数跟纯计算对得上', async () => {
    const { clock } = manualClock()
    const fns = createFunctions(simEnv(clock))
    const out = run<{ symbol: string; last: number; change: number; volatility: number; maxDrawdown: number }[]>(
      byName(fns, 'stats'),
      { symbols: [SIM1.ref, SIM2.ref, 'X@nowhere'], interval: 'H1', count: 48 },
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
  const fns = createFunctions({ source: () => null, link: () => {} })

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
    const linkFn = byName(createFunctions({ source: () => null, link }), 'link')
    expect(linkFn.requiresUserActivation).toBe(true)
    expect(linkFn.allowedCallers).toBe('rendererOnly')
    run(linkFn, { symbol: SIM1.ref })
    expect(link).toHaveBeenCalledWith(SIM1.ref)
  })
})
