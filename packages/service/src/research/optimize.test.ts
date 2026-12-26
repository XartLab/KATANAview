// SPDX-License-Identifier: AGPL-3.0-only
import { request } from 'node:http'
import type { StrategyResult } from '@katanaview/execution/strategy'
import { dailyReturns, reportStats, riskStats, splitBar } from '@katanaview/market/backtest-stats'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { MAX_COMBOS, optimize } from './optimize.ts'
import { COMPILE_TIMEOUT, type RunStats, type ScriptRunner } from './script-runner.ts'

// 参数优化的接口（#1105，决策记录 0065）：真的编译器、真的 Worker 线程、真的 HTTP。

const origin = 'http://127.0.0.1:5173'
const token = generateToken()
let service: Service
let port: number
beforeAll(async () => {
  service = createService({ token, allowedOrigins: [origin], version: '0' })
  port = await service.listen(0)
})
afterAll(() => service.close())

const headers = () => ({ ...goodHeaders(port, origin, token), 'content-type': 'application/json' })
const post = (path: string, body: unknown) =>
  send({ port, path, method: 'POST', headers: headers(), body: JSON.stringify(body) })

// 双均线，快、慢两个参数。
const CROSS = `
let fast: f64 = NaN
let slow: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const f = fast
  const s = slow
  fast = isNaN(f) ? close : f + (close - f) * 2.0 / (input(0) + 1.0)
  slow = isNaN(s) ? close : s + (close - s) * 2.0 / (input(1) + 1.0)
  if (isNaN(f)) return
  if (f <= s && fast > slow) strategyEntry(0, 1, 0)
  if (f >= s && fast < slow) strategyClose(0)
}`

/** 固定种子的随机走势，十天的 15 分钟线。 */
const bars = (() => {
  const out: number[][] = []
  let price = 60_000
  let seed = 7
  for (let index = 0; index < 960; index++) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    const open = price
    price = Math.round(open * (1 + (seed / 2_147_483_648 - 0.5) * 0.01) * 10) / 10
    out.push([index * 900_000, open, Math.max(open, price) + 5, Math.min(open, price) - 5, price, 50])
  }
  return out
})()
const base = {
  source: CROSS,
  slots: 0,
  bars,
  strategy: { initial_capital: 10_000, commission_percent: 0.05, slippage_ticks: 2, qty_type: 'cash', qty_value: 5000 },
  tickSize: '0.1',
  qtyStep: '0',
  exits: { stopLossPercent: 2, takeProfitPercent: null, maxHoldDays: null },
}
const split = splitBar(bars.length)
const stats = { split, perYear: { inSample: 365, whole: 365 }, riskFreePercent: 2, daily: true }
const combos = [3, 5, 8, 12].flatMap((fast) => [15, 20, 30].map((slow) => [fast, slow]))

type Row = { type: string; index: number; error?: string } & RunStats
const lines = (body: string) =>
  body
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Row)

describe('参数优化的接口', () => {
  it(
    '每一组跟单独回测同参数的结果逐项一致，再跑一遍一字不差',
    async () => {
      const reply = await post('/research/optimize', { ...base, combos, stats })
      expect(reply.status).toBe(200)
      const all = lines(reply.body)
      expect(all[0]).toMatchObject({ type: 'start', total: combos.length })
      expect(all.at(-1)).toEqual({ type: 'done' })
      const rows = all.slice(1, -1).sort((a, b) => a.index - b.index)
      expect(rows.map((row) => row.index)).toEqual(combos.map((_, index) => index))
      for (const [index, inputs] of combos.entries()) {
        const single = JSON.parse((await post('/research/backtest', { ...base, inputs })).body) as StrategyResult
        const report = reportStats(single.trades, single.equity, 10_000)
        const times = bars.map((bar) => bar[0]!)
        expect(report.count, '样本里要有平仓的交易').toBeGreaterThan(0)
        const { whole, inSample, outSample } = rows[index]!
        expect(whole).toEqual({
          profit: report.finalEquity - 10_000,
          returnRate: report.finalEquity / 10_000 - 1,
          maxDrawdown: report.maxDrawdown,
          maxDrawdownRate: report.maxDrawdownPct,
          sharpe: riskStats(dailyReturns(times, single.equity, 10_000), report.finalEquity / 10_000, 365, 2).sharpe,
          profitFactor: report.profitFactor,
          winRate: report.winRate,
          trades: report.count,
        })
        expect(inSample.profit).toBe(single.equity[split - 1]! - 10_000)
        expect(outSample.profit).toBe(single.equity.at(-1)! - single.equity[split - 1]!)
        expect(inSample.trades + outSample.trades).toBe(report.count)
      }
      const strip = (row: Row) => ({ ...row, ms: 0 })
      const again = lines((await post('/research/optimize', { ...base, combos, stats })).body)
      expect(
        again
          .slice(1, -1)
          .sort((a, b) => a.index - b.index)
          .map(strip),
      ).toEqual(rows.map(strip))
    },
    COMPILE_TIMEOUT,
  )

  it(
    '带上资金费、按仓位差收费（图上永续发的就是这样）：用回图上，净收益、回撤、笔数逐项相同',
    async () => {
      const funding = Array.from({ length: 33 }, (_, at) => [(at - 1) * 28_800_000, at % 2 ? 0.03 : -0.01])
      const chart = { ...base, netRebalance: true, funding }
      const reply = await post('/research/optimize', { ...chart, combos: [[5, 20]], stats })
      const { whole } = lines(reply.body)[1]!
      const single = JSON.parse((await post('/research/backtest', { ...chart, inputs: [5, 20] })).body)
      const report = reportStats(single.trades, single.equity, 10_000)
      expect(single.funding.kind).toBe('ok')
      expect(single.funding.charges.length).toBeGreaterThan(0)
      expect(whole).toMatchObject({
        profit: report.finalEquity - 10_000,
        maxDrawdown: report.maxDrawdown,
        maxDrawdownRate: report.maxDrawdownPct,
        trades: report.count,
      })
    },
    COMPILE_TIMEOUT,
  )

  it(
    '资金费历史不够长：盖不住持仓的那组标出来，没拿过仓位的那组不标',
    async () => {
      const funding = Array.from({ length: 10 }, (_, at) => [(20 + at) * 28_800_000, 0.01])
      const asked = {
        ...base,
        funding,
        combos: [
          [5, 20],
          [30, 30],
        ],
        stats,
      }
      const rows = lines((await post('/research/optimize', asked)).body).slice(1, -1)
      expect(rows.sort((a, b) => a.index - b.index).map((row) => row.fundingShort)).toEqual(['inSample', undefined])
    },
    COMPILE_TIMEOUT,
  )

  it(
    '只有样本外缺资金费历史：样本内照算；wholeFunding 是 false 时整段不算，样本内一字不差',
    async () => {
      const [from, until] = [bars[0]![0]!, bars[split]![0]!]
      const funding = Array.from({ length: Math.ceil((until - from) / 28_800_000) }, (_, at) => [
        from + at * 28_800_000,
        0.01,
      ])
      const ask = async (more: object) =>
        lines(
          (await post('/research/optimize', { ...base, funding, combos: [[5, 20]], stats: { ...stats, ...more } }))
            .body,
        )[1]!
      const [short, apart] = [await ask({}), await ask({ wholeFunding: false })]
      expect(short.fundingShort).toBe('whole')
      expect(apart.fundingShort).toBeUndefined()
      expect(apart.inSample).toEqual(short.inSample)
      expect(apart.whole).toEqual(short.whole)
      const { funding: _funding, ...plain } = { ...base, funding }
      const [, free] = lines((await post('/research/optimize', { ...plain, combos: [[5, 20]], stats })).body)
      expect(apart.whole).toEqual(free!.whole)
      expect(apart.inSample.profit).not.toBe(free!.inSample.profit)
    },
    COMPILE_TIMEOUT,
  )

  it(
    '样本内的读数不受样本外行情影响：换掉后三成 K 线，样本内一字不差',
    async () => {
      const bent = bars.map((bar, index) => (index < split ? bar : [bar[0]!, 1000, 1010, 990, 1000, 50]))
      const [real, changed] = await Promise.all(
        [bars, bent].map(async (series) => {
          const reply = await post('/research/optimize', { ...base, bars: series, combos: [[5, 20]], stats })
          return lines(reply.body)[1]!
        }),
      )
      expect(changed!.inSample).toEqual(real!.inSample)
      expect(changed!.outSample).not.toEqual(real!.outSample)
    },
    COMPILE_TIMEOUT,
  )

  it(
    '样本内到切分点前一根为止：一直拿着仓位，切分点那一根暴跌，样本内看不见，样本外从这一根算起',
    async () => {
      const hold = `let started = false
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  if (!started) strategyEntry(0, 1, 0)
  started = true
}`
      const flat = (price: number) => [price, price, price, price]
      const crash = bars.map((bar, index) => [bar[0]!, ...flat(index < split ? 100 : 50), 1])
      const free = { ...base.strategy, commission_percent: 0, slippage_ticks: 0 }
      const body = { source: hold, slots: 0, bars: crash, strategy: free, tickSize: '0.1', qtyStep: '0', stats }
      const reply = await post('/research/optimize', { ...body, combos: [[0]] })
      const row = lines(reply.body)[1]!
      expect(row.inSample).toMatchObject({ profit: 0, maxDrawdown: 0 })
      expect(row.outSample).toMatchObject({ profit: -2500, maxDrawdown: -2500 })
    },
    COMPILE_TIMEOUT,
  )

  it(
    '同向调仓只按差额收费、不算平仓；看某一组的完整报告是同一个数，不要求时照原样',
    async () => {
      // 每根收盘换一次目标：4、6、3 手轮着来，最后清空。
      const steps = `let index = 0
let held: f64 = 0
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const target: f64 = index >= 8 ? 0 : index % 3 == 0 ? 4 : index % 3 == 1 ? 6 : 3
  index++
  if (target == held) return
  if (held > 0) strategyClose(0)
  if (target > 0) strategyEntry(0, 1, target)
  held = target
}`
      const flat = bars.slice(0, 12).map((bar) => [bar[0]!, 100, 100, 100, 100, 1e6])
      const strategy = { ...base.strategy, commission_percent: 1, slippage_ticks: 0 }
      const body = { source: steps, slots: 0, bars: flat, strategy, tickSize: '0.1', qtyStep: '0' }
      const basis = { ...stats, split: 10 }
      const single = async (extra: object) =>
        JSON.parse((await post('/research/backtest', { ...body, inputs: [0], ...extra })).body) as StrategyResult
      const row = lines(
        (await post('/research/optimize', { ...body, combos: [[0]], stats: basis, netRebalance: true })).body,
      )[1]!
      // 仓位 4 6 3 4 6 3 4 6 0：一共变动 4+2+3+1+2+3+1+2+6 = 24 手，价 100，费率 1%。
      expect(row.whole).toMatchObject({ trades: 1, profit: -24 })
      const net = await single({ netRebalance: true })
      expect([net.equity.at(-1), net.trades.length]).toEqual([10_000 - 24, 1])
      const raw = await single({})
      expect([raw.equity.at(-1), raw.trades.length]).toEqual([10_000 - 72, 8])
    },
    COMPILE_TIMEOUT,
  )

  it('写坏了回 400 并说是哪一项', async () => {
    const field = async (body: object) => {
      const reply = await post('/research/optimize', { ...base, combos, stats, ...body })
      return [reply.status, (JSON.parse(reply.body) as { field: string }).field]
    }
    expect(await field({ combos: [] })).toEqual([400, 'combos'])
    expect(await field({ combos: [[1, 2], [1]] })).toEqual([400, 'combos'])
    expect(await field({ combos: Array.from({ length: MAX_COMBOS + 1 }, () => [1, 2]) })).toEqual([400, 'combos'])
    expect(await field({ stats: { ...stats, split: bars.length } })).toEqual([400, 'stats'])
    expect(await field({ tickSize: 'x' })).toEqual([400, 'strategy'])
    expect(await field({ netRebalance: 1 })).toEqual([400, 'netRebalance'])
  })

  it('断开就停：后面排队的那次马上轮到', async () => {
    const spin = `export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
        for (let i: f64 = 0; i < input(0); i++) out(0, i)
      }`
    const outgoing = request({
      host: '127.0.0.1',
      port,
      path: '/research/optimize',
      method: 'POST',
      headers: headers(),
    })
    outgoing.on('error', () => {})
    const started = new Promise<void>((resolve) =>
      outgoing.on('response', (response) => response.once('data', () => resolve())),
    )
    // 每组都会跑到 2 秒超时；300 组全跑完要几分钟。
    outgoing.end(JSON.stringify({ ...base, source: spin, slots: 1, combos: Array(300).fill([1e12]), stats }))
    await started
    const next = post('/research/optimize', { ...base, combos: [[5, 20]], stats })
    outgoing.destroy()
    expect(lines((await next).body).map((line) => line.type)).toEqual(['start', 'row', 'done'])
  }, 20_000)
})

describe('参数优化的调度', () => {
  const job = (count: number) => ({
    source: '',
    bars: new Float64Array(),
    slots: 0,
    combos: Array.from({ length: count }, (_, index) => Float64Array.of(index)),
    strategy: {} as never,
    stats,
  })

  it('一组失败不影响别的；取消后不再开新的一组，线程都关掉', async () => {
    const abort = new AbortController()
    const seen: number[] = []
    let open = 0
    const runner = () => {
      open++
      return {
        stats: async (_source: string, _bars: Float64Array, _slots: number, inputs: Float64Array) => {
          await Promise.resolve()
          return inputs[0] === 1 ? { ok: false, error: 'timeout' } : { ok: true, stats: {} as RunStats }
        },
        close: async () => {
          open--
        },
      } as unknown as ScriptRunner
    }
    const errors: number[] = []
    await optimize(
      job(50),
      abort.signal,
      {
        start: () => {},
        row: (index, run) => {
          seen.push(index)
          if (!run.ok) errors.push(index)
          if (seen.length === 6) abort.abort()
        },
      },
      runner,
    )
    expect(errors).toEqual([1])
    expect(seen).toHaveLength(6)
    expect(open).toBeLessThanOrEqual(0)
  })

  it('跑完就把线程关掉', async () => {
    let open = 0
    const runner = () => {
      open++
      return {
        stats: async () => ({ ok: true, stats: {} as RunStats }),
        close: async () => {
          open--
        },
      } as unknown as ScriptRunner
    }
    await optimize(job(3), new AbortController().signal, { start: () => {}, row: () => {} }, runner)
    expect(open).toBe(0)
  })

  /** 一组跑起来就不回来，直到线程被结束；真线程遇上死循环就是这样。 */
  const stuck = (log: string[], name: string) => () => {
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    return {
      stats: async () => {
        log.push(`${name} 开跑`)
        await ended
        return { ok: false, error: 'closed' }
      },
      close: async () => {
        log.push(`${name} 关线程`)
        end()
      },
    } as unknown as ScriptRunner
  }

  it('取消当场结束正在跑的线程，不等这一组跑完；排队的那次等它关了线程才开跑', async () => {
    const log: string[] = []
    const [first, second] = [new AbortController(), new AbortController()]
    const quiet = { start: () => {}, row: () => {} }
    const one = optimize(job(1), first.signal, quiet, stuck(log, '甲'))
    const two = optimize(job(1), second.signal, quiet, stuck(log, '乙'))
    await vi.waitFor(() => expect(log).toEqual(['甲 开跑']))
    // 甲还占着，乙一直排着。
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(log).toEqual(['甲 开跑'])
    const at = performance.now()
    first.abort()
    await one
    // 脚本自己的时限是 2 秒，等到那时才停就不算当场结束。
    expect(performance.now() - at).toBeLessThan(1000)
    await vi.waitFor(() => expect(log.at(-1)).toBe('乙 开跑'))
    expect(log.indexOf('甲 关线程')).toBeLessThan(log.indexOf('乙 开跑'))
    second.abort()
    await two
  }, 5000)
})
