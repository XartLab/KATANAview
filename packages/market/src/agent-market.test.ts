// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { Adjust, Bar } from '@katanaview/chart/datafeed'
import { describe, expect, it } from 'vite-plus/test'
import { adjustBars, exRightsRatio, type AdjustFactor } from './adjust'
import golden from './agent-market.golden.json'
import {
  agentMarketBars,
  agentMarketSearch,
  agentSymbolRef,
  MARKET_BARS_MAX,
  type AgentBarsConnection,
  type AgentMarketContext,
} from './agent-market'
import type { Instrument } from './instruments'
import { isTradingDay } from './rules'

// 品种搜索与 K 线两个工具的金样例（#3105）：同一组手写的目录、连接与柱，每次调用交给模型的 JSON 逐字对上 agent-market.golden.json。
// 「功能不在就会失败」：改掉代码归一、搜索排序、复权口径、除权参考价、板块涨跌幅、炸板判定、停牌日、截断任何一处，对应那次调用就红。

type BarSpec = { t: string; o: number; h: number; l: number; c: number; v: number }
type SeriesSpec =
  | { bars: BarSpec[]; exRights?: { date: string; prevClose: number; cash?: number; bonus?: number }[] }
  | { synthetic: { from: string; count: number } }
type Expected = { value: unknown } | { length: number; sha256: string; sample: unknown }
type Golden = {
  fetchedAt: number
  connections: Record<string, { id: string; name: string; canAdjust: boolean }>
  instruments: Instrument[]
  series: Record<string, SeriesSpec>
  calls: { tool: 'market_search' | 'market_bars'; args: unknown[] }[]
  expected: Expected[]
}
const data = golden as unknown as Golden

const timeOf = (t: string) => (t.length === 10 ? Date.parse(`${t}T00:00:00Z`) : Date.parse(t))

/** 合成的长序列：从 from 起的 count 个 A 股交易日，收盘 10 + (i % 7) × 0.1，开盘低 0.05、高低各差 0.1，量 1000 + i。 */
function synthetic(from: string, count: number): Bar[] {
  const out: Bar[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); out.length < count; at += 86_400_000) {
    if (!isTradingDay(new Date(at).toISOString().slice(0, 10), 'cn')) continue
    const close = Number((10 + (out.length % 7) * 0.1).toFixed(2))
    out.push({ time: at, open: close - 0.05, high: close + 0.1, low: close - 0.1, close, volume: 1000 + out.length })
  }
  return out
}

/** 后复权因子：每次除权除息的比例（adjust.ts 的 exRightsRatio）连乘，从除权日起生效。 */
function factorsOf(events: { date: string; prevClose: number; cash?: number; bonus?: number }[] = []): AdjustFactor[] {
  let factor = 1
  return events.map((event) => ({ time: timeOf(event.date), factor: (factor *= exRightsRatio(event)) }))
}

function context(): AgentMarketContext {
  return {
    instruments: () => Promise.resolve({ instruments: data.instruments }),
    connection: (ref): AgentBarsConnection | null => {
      const venue = ref.slice(ref.lastIndexOf('.') + 1)
      const link = data.connections[venue]
      if (!link) return null
      return {
        connection: { id: link.id, name: link.name },
        canAdjust: link.canAdjust,
        now: () => data.fetchedAt,
        fetch: (interval: string, adjust: Adjust, limit: number) => {
          const spec = data.series[`${ref}|${interval}`]
          if (!spec) return Promise.resolve([])
          if ('synthetic' in spec)
            return Promise.resolve(synthetic(spec.synthetic.from, spec.synthetic.count).slice(-limit))
          const raw = spec.bars.map((bar) => ({
            time: timeOf(bar.t),
            open: bar.o,
            high: bar.h,
            low: bar.l,
            close: bar.c,
            volume: bar.v,
          }))
          return Promise.resolve(adjustBars(raw, factorsOf(spec.exRights), adjust).slice(-limit))
        },
      }
    },
  }
}

const run = (call: Golden['calls'][number]) =>
  call.tool === 'market_search'
    ? agentMarketSearch(context(), call.args[0], call.args[1])
    : agentMarketBars(context(), call.args[0], call.args[1])

/** 长的（截断那次）存长度、sha256 与一份去掉中间柱的样子（看得懂）；短的存值。 */
function expectedOf(result: unknown): Expected {
  const text = JSON.stringify(result)
  if (text.length <= 20_000) return { value: result }
  const bars = (result as { bars: unknown[] }).bars
  return {
    length: text.length,
    sha256: createHash('sha256').update(text).digest('hex'),
    sample: { ...(result as object), bars: [bars[0], bars.at(-1)] },
  }
}

describe('品种搜索与 K 线的金样例', () => {
  it('每次调用交给模型的 JSON 逐字相同', async () => {
    expect(data.expected).toHaveLength(data.calls.length)
    for (const [index, call] of data.calls.entries()) {
      const result = await run(call)
      const expected = data.expected[index]
      const label = `${call.tool} ${JSON.stringify(call.args)}`
      if ('value' in expected) expect(JSON.stringify(result), label).toBe(JSON.stringify(expected.value))
      else expect(expectedOf(result), label).toEqual(expected)
    }
  })

  it('500 根放得进一次工具结果：截断那次交回 500 根，写明截了几根', async () => {
    const index = data.calls.findIndex((call) => call.tool === 'market_bars' && call.args[0] === '605992')
    const result = (await run(data.calls[index])) as { rowCount: number; truncated?: { omittedRows: number } }
    expect(result.rowCount).toBe(MARKET_BARS_MAX)
    expect(result.truncated?.omittedRows).toBe(100)
  })
})

describe('目录没取到与代码里带点的品种（#3108 评审）', () => {
  const failure = { source: 'service:sim', name: '模拟行情', message: 'HTTP 503' }
  /** 同金样例的上下文，品种目录换成 instruments、并带上没取到的数据源。 */
  function withDirectory(instruments: Instrument[], failures: (typeof failure)[]): AgentMarketContext {
    const base = context()
    return { ...base, instruments: () => Promise.resolve({ instruments, failures }) }
  }

  it('目录全部没取到：搜索与 K 线都回 ok: false 和原因，不说「没有这只」', async () => {
    const ctx = withDirectory([], [failure])
    const search = await agentMarketSearch(ctx, '605990')
    expect(search).toEqual({ ok: false, message: '品种目录没取到：模拟行情（service:sim）：HTTP 503' })
    const bars = await agentMarketBars(ctx, '605990', { count: 2 })
    expect(bars).toEqual({
      ok: false,
      message: '605990.XSHG 所在连接的品种目录没取到：模拟行情（service:sim）：HTTP 503',
    })
  })

  it('部分没取到：保留能用的结果，写明缺哪些数据源', async () => {
    const tdx = { source: 'service:tdx', name: '通达信', message: '超时' }
    // 通达信（北交所）的目录没取到：目录里只有别的源的品种。
    const ctx = withDirectory(
      data.instruments.filter((item) => item.venue !== 'BJSE'),
      [tdx],
    )
    const search = (await agentMarketSearch(ctx, '605990')) as {
      ok: boolean
      results: unknown[]
      missingSources?: unknown
    }
    expect(search.ok).toBe(true)
    expect(search.results).toHaveLength(1)
    expect(search.missingSources).toEqual([tdx])
    // 别的源没取到不影响这一只：照常取数，结果里也写明缺哪些源。
    const bars = (await agentMarketBars(ctx, '605990', { count: 2 })) as { ok: boolean; missingSources?: unknown }
    expect(bars.ok).toBe(true)
    expect(bars.missingSources).toEqual([tdx])
    // 这一只所在的连接没取到目录：说没取到，不说目录里没有。
    const missing = await agentMarketBars(ctx, '920999', { count: 2 })
    expect(missing).toEqual({ ok: false, message: '920999.BJSE 所在连接的品种目录没取到：通达信（service:tdx）：超时' })
  })

  it('代码里带点的品种（BRK.B.BIT）按最后一个点分代码与场所，同 parseSymbolRef', () => {
    expect(agentSymbolRef('BRK.B.BIT')).toBe('BRK.B.BIT')
    expect(agentSymbolRef('BRK.B.XNYS')).toBe('BRK.B.XNYS')
    expect(agentSymbolRef('00700.XHKG')).toBe('00700.XHKG')
    // 场所不认识的不当品种 id
    expect(agentSymbolRef('BRK.B')).toBeNull()
    expect(agentSymbolRef('贵州茅台')).toBeNull()
  })
})
