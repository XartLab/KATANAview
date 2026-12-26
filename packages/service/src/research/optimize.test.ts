// SPDX-License-Identifier: AGPL-3.0-only
import { request } from 'node:http'
import type { StrategyResult } from '@katanaview/execution/strategy'
import { dailyReturns, reportStats, riskStats, splitBar } from '@katanaview/market/backtest-stats'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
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
const stats = { split, perYear: 365, riskFreePercent: 2, daily: true }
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
})
