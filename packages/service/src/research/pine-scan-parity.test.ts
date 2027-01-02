// SPDX-License-Identifier: AGPL-3.0-only
import { rulesFor } from '@katanaview/market/rules'
import { SIM_EPOCH } from '@katanaview/market/sim'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import type { PineEngine } from '@katanaview/pine-wasm'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter, SIM_SOURCE_ID } from '../dev/sim-source.ts'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import { createService, type Service } from '../server.ts'
import { createScope } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import type { DailyArchive, ScanBar, ScanMember } from './market-data.ts'
import { extractPineScanOutputs, loadPineEngine } from './pine-scan.ts'
import { scanPineSet, scanSet, type LimitRuleOf, type LoadedBars } from './scan-set.ts'
import { COMPILE_TIMEOUT, createScriptRunner } from './script-runner.ts'

// Pine 批量扫描（#3987 第 6 项）与旧脚本扫描（@katanaview/script）在相同 K 线上的逐项对账，
// 覆盖海龟突破、A 股涨停打板 + 连板数、均线交叉（注明 EMA 起步差异）、无 plot 策略兜底列，
// 以及 /research/universe(limitUp) → /research/scan(language: 'pine') 全链路。

const DAY = 86_400_000
const START = Date.UTC(2025, 0, 2)
const ORIGIN = 'http://127.0.0.1:5173'

const running: Service[] = []
afterEach(async () => {
  for (const service of running.splice(0)) await service.close()
})

let pine: PineEngine
beforeAll(async () => {
  pine = await loadPineEngine()
})

const makeBars = (closes: readonly number[]): ScanBar[] =>
  closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1]!
    const high = Math.max(open, close) + 0.3
    const low = Math.min(open, close) - 0.3
    return {
      time: START + index * DAY,
      open,
      high,
      low,
      close,
      volume: 10_000 + index * 100,
      amount: close * (10_000 + index * 100),
      prevClose: index === 0 ? null : closes[index - 1]!,
    }
  })

const limitRule: LimitRuleOf = (member, time) => {
  const symbol = parseRef(member.symbol)
  const instrument = symbol ? toInstrument(symbol, member.name ?? '') : null
  if (!instrument) return null
  const rules = rulesFor(instrument, time)
  return rules ? { percent: rules.priceLimitPercent, tickSize: instrument.tickSize } : null
}

const LEGACY_TURTLE = `
const MAX: i32 = 200
const highs = new StaticArray<f64>(MAX)
const lows = new StaticArray<f64>(MAX)
let count: i32 = 0
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const entryN = <i32>input(0)
  const exitN = <i32>input(1)
  if (count >= entryN) {
    let upper: f64 = -Infinity
    for (let i = 1; i <= entryN; i++) upper = Math.max(upper, highs[(count - i) % MAX])
    out(0, upper)
  }
  if (count >= exitN) {
    let lower: f64 = Infinity
    for (let i = 1; i <= exitN; i++) lower = Math.min(lower, lows[(count - i) % MAX])
    out(1, lower)
  }
  highs[count % MAX] = high
  lows[count % MAX] = low
  count++
}`

const PINE_TURTLE = `//@version=6
strategy("Turtle Breakout", overlay=true)
entryN = input.int(20, "Entry breakout", minval=2)
exitN = input.int(10, "Exit breakout", minval=2)
upper = ta.highest(high, entryN)[1]
lower = ta.lowest(low, exitN)[1]
plot(upper, "Upper", color=color.green)
plot(lower, "Lower", color=color.orange)
if close > upper
    strategy.entry("Breakout", strategy.long)
if close < lower
    strategy.close("Breakout")
`

const LEGACY_LIMIT_UP = `
let previousClose: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  if (!isNaN(previousClose)) {
    const limit = Math.round(previousClose * (1.0 + input(0) / 100.0) * 100.0) / 100.0
    if (close >= limit - 0.005 && close >= high - 0.005) out(0, high)
  }
  previousClose = close
}`

const PINE_LIMIT_UP = `//@version=6
strategy("Limit-up Next Day", overlay=true)
pct = input.float(10, "Price limit, %")
limitPrice = math.round(close[1] * (1.0 + pct / 100.0) * 100.0) / 100.0
hit = not na(close[1]) and close >= limitPrice - 0.005 and close >= high - 0.005
plotshape(hit, title="Limit up", style=shape.triangledown, location=location.abovebar, color=color.red)
if hit
    strategy.entry("Limit-up", strategy.long)
`

const LEGACY_MA_CROSS = `
let fast: f64 = NaN
let slow: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const kf = 2.0 / (input(0) + 1.0)
  const ks = 2.0 / (input(1) + 1.0)
  fast = isNaN(fast) ? close : close * kf + fast * (1.0 - kf)
  slow = isNaN(slow) ? close : close * ks + slow * (1.0 - ks)
  out(0, fast)
  out(1, slow)
}`

const PINE_MA_CROSS = `//@version=6
strategy("MA Cross", overlay=true)
fastLen = input.int(9, "Fast length", minval=1)
slowLen = input.int(21, "Slow length", minval=1)
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast", color=color.aqua)
plot(slow, "Slow", color=color.orange)
if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)
if ta.crossunder(fast, slow)
    strategy.close("Long")
`

const PINE_PLOTLESS_STRATEGY = `//@version=6
strategy("BarUpDn Strategy", overlay=true, initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=10)
if close > open and open > close[1]
    strategy.entry("BarUp", strategy.long)
if close < open and open < close[1]
    strategy.entry("BarDn", strategy.short)
`

const compiles = { timeout: COMPILE_TIMEOUT }

describe('Pine 批量扫描与旧脚本逐项对账（#3987 第 6 项）', () => {
  it('海龟突破（20/10）：Upper 与 Lower 最后两根与旧脚本完全一致', compiles, async () => {
    const runner = createScriptRunner()
    try {
      const seriesA = makeBars(Array.from({ length: 40 }, (_, i) => 10 + Math.sin(i * 0.4) * 2 + i * 0.05))
      const seriesB = makeBars(Array.from({ length: 40 }, (_, i) => 30 - i * 0.15 + Math.cos(i * 0.3)))
      const bySymbol = new Map<string, ScanBar[]>([
        ['600001.XSHG', seriesA],
        ['000001.XSHE', seriesB],
      ])
      const members: ScanMember[] = [
        { symbol: '600001.XSHG', name: '沪样本' },
        { symbol: '000001.XSHE', name: '深样本' },
      ]
      const load = async (member: ScanMember): Promise<LoadedBars> => ({ ok: true, bars: bySymbol.get(member.symbol)! })

      const [legacy, pineRes] = await Promise.all([
        scanSet({
          runner,
          job: { source: LEGACY_TURTLE, slots: 2, inputs: Float64Array.from([20, 10]) },
          members,
          load,
        }),
        scanPineSet({ engine: pine, job: { source: PINE_TURTLE, interval: 'D' }, members, load }),
      ])
      expect(legacy.ok).toBe(true)
      expect(pineRes.ok).toBe(true)
      if (!legacy.ok || !pineRes.ok) return
      expect(pineRes.outputs.map((item) => item.title)).toEqual(['Upper', 'Lower'])
      for (let i = 0; i < members.length; i++) {
        const lRow = legacy.rows[i]!
        const pRow = pineRes.rows[i]!
        expect('values' in lRow && 'values' in pRow).toBe(true)
        if (!('values' in lRow) || !('values' in pRow)) continue
        for (let slot = 0; slot < 2; slot++) {
          expect(pRow.values[slot]).toBeCloseTo(lRow.values[slot]!, 10)
          expect(pRow.previous[slot]).toBeCloseTo(lRow.previous[slot]!, 10)
        }
      }
    } finally {
      await runner.close()
    }
  })

  it('A 股涨停打板：plotshape 命中状态与连板数 basics.limitStreak 和旧脚本一致', compiles, async () => {
    const runner = createScriptRunner()
    try {
      // 004998 最后一天一字涨停（10.00 → 11.00，+10%）；600001 正常微涨（10.00 → 10.10）。
      const limitUpBars: ScanBar[] = [
        { time: START, open: 9.8, high: 10.1, low: 9.7, close: 10.0, volume: 10_000, amount: 100_000, prevClose: 9.8 },
        {
          time: START + DAY,
          open: 11.0,
          high: 11.0,
          low: 11.0,
          close: 11.0,
          volume: 20_000,
          amount: 220_000,
          prevClose: 10.0,
        },
      ]
      const normalBars: ScanBar[] = [
        { time: START, open: 9.9, high: 10.1, low: 9.8, close: 10.0, volume: 10_000, amount: 100_000, prevClose: 9.9 },
        {
          time: START + DAY,
          open: 10.0,
          high: 10.2,
          low: 9.95,
          close: 10.1,
          volume: 11_000,
          amount: 111_100,
          prevClose: 10.0,
        },
      ]
      const bySymbol = new Map<string, ScanBar[]>([
        ['004998.XSHE', limitUpBars],
        ['600001.XSHG', normalBars],
      ])
      const members: ScanMember[] = [
        { symbol: '004998.XSHE', name: '深主板样本' },
        { symbol: '600001.XSHG', name: '沪主板样本' },
      ]
      const load = async (member: ScanMember): Promise<LoadedBars> => ({ ok: true, bars: bySymbol.get(member.symbol)! })

      const [legacy, pineRes] = await Promise.all([
        scanSet({
          runner,
          job: { source: LEGACY_LIMIT_UP, slots: 1, inputs: Float64Array.from([10]) },
          members,
          load,
          basics: { limitRule },
        }),
        scanPineSet({
          engine: pine,
          job: { source: PINE_LIMIT_UP, interval: 'D' },
          members,
          load,
          basics: { limitRule },
        }),
      ])
      expect(legacy.ok).toBe(true)
      expect(pineRes.ok).toBe(true)
      if (!legacy.ok || !pineRes.ok) return
      expect(pineRes.outputs.map((item) => item.title)).toEqual(['Limit up'])

      const lHit = legacy.rows[0]!
      const pHit = pineRes.rows[0]!
      const lMiss = legacy.rows[1]!
      const pMiss = pineRes.rows[1]!
      expect('values' in lHit && 'values' in pHit && 'values' in lMiss && 'values' in pMiss).toBe(true)
      if (!('values' in lHit) || !('values' in pHit) || !('values' in lMiss) || !('values' in pMiss)) return

      // 涨停当日两者均有正值输出（旧脚本写 high=11，Pine plotshape 回收盘价 11），前一根均未触发（null），未涨停股均为 null。
      expect(lHit.values[0]).toBe(11)
      expect(pHit.values[0]).toBe(11)
      expect(lHit.previous[0]).toBeNull()
      expect(pHit.previous[0]).toBeNull()
      expect(lMiss.values[0]).toBeNull()
      expect(pMiss.values[0]).toBeNull()
      expect(pHit.basics?.limitStreak).toBe(1)
      expect(lHit.basics?.limitStreak).toBe(1)
      expect(pMiss.basics?.limitStreak).toBe(0)
      expect(lMiss.basics?.limitStreak).toBe(0)
    } finally {
      await runner.close()
    }
  })

  it('均线交叉（EMA 9/21）：预热后稳态数值与旧脚本收敛至 1e-4 内，仅存在首段种子口径差', compiles, async () => {
    const runner = createScriptRunner()
    try {
      // 160 根 K 线：旧脚本第 0 根直接用 close[0] 初始化 EMA，Pine ta.ema 用前 n 根 SMA 初始化，
      // 经过 160 根衰减（(1 - 2/22)^140 ≈ 1.4e-6），稳态差异小于 1e-4，交叉方向完全一致。
      const closes = Array.from({ length: 160 }, (_, i) => 100 + Math.sin(i * 0.12) * 8 + i * 0.08)
      const bars = makeBars(closes)
      const members: ScanMember[] = [{ symbol: '600001.XSHG', name: '均线样本' }]
      const load = async (): Promise<LoadedBars> => ({ ok: true, bars })

      const [legacy, pineRes] = await Promise.all([
        scanSet({
          runner,
          job: { source: LEGACY_MA_CROSS, slots: 2, inputs: Float64Array.from([9, 21]) },
          members,
          load,
        }),
        scanPineSet({ engine: pine, job: { source: PINE_MA_CROSS, interval: 'D' }, members, load }),
      ])
      expect(legacy.ok).toBe(true)
      expect(pineRes.ok).toBe(true)
      if (!legacy.ok || !pineRes.ok) return
      const lRow = legacy.rows[0]!
      const pRow = pineRes.rows[0]!
      if (!('values' in lRow) || !('values' in pRow)) throw new Error('expected hit row')
      expect(Math.abs(pRow.values[0]! - lRow.values[0]!)).toBeLessThan(1e-4)
      expect(Math.abs(pRow.values[1]! - lRow.values[1]!)).toBeLessThan(1e-4)
      expect(Math.abs(pRow.previous[0]! - lRow.previous[0]!)).toBeLessThan(1e-4)
      expect(Math.abs(pRow.previous[1]! - lRow.previous[1]!)).toBeLessThan(1e-4)
      expect(Math.sign(pRow.values[0]! - pRow.values[1]!)).toBe(Math.sign(lRow.values[0]! - lRow.values[1]!))
    } finally {
      await runner.close()
    }
  })

  it('无 plot 的 Pine 策略（如 TradingView 内置策略）：自动输出 Position 与 Equity 两列', () => {
    const bars: ScanBar[] = [
      { time: START, open: 10, high: 10.5, low: 9.8, close: 10.0, volume: 1000, amount: 10_000 },
      { time: START + DAY, open: 10.2, high: 11.0, low: 10.1, close: 10.8, volume: 1000, amount: 10_800 },
      { time: START + 2 * DAY, open: 11.0, high: 11.6, low: 10.9, close: 11.5, volume: 1000, amount: 11_500 },
      { time: START + 3 * DAY, open: 11.6, high: 12.2, low: 11.5, close: 12.0, volume: 1000, amount: 12_000 },
    ]
    const raw = pine.run({
      source: PINE_PLOTLESS_STRATEGY,
      bars: bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume] as const),
      intervalMs: DAY,
      ticker: '600001.XSHG',
      tick: 0.01,
      logs: false,
    })
    expect(raw.ok).toBe(true)
    if (!raw.ok) return
    const extracted = extractPineScanOutputs(raw, bars)
    expect(extracted.outputs.map((item) => item.title)).toEqual(['Position', 'Equity'])
    // 第 1 根阳线且开盘 > 前收 → 第 2 根开盘 11.0 买进 10 股，收盘 12.0 时浮盈 +10，权益 10010。
    expect(extracted.values[0]).toBe(10)
    expect(extracted.values[1]).toBeCloseTo(10_010, 6)
    expect(extracted.previous[0]).toBe(10)
  })

  it('HTTP 全链路：/research/universe(limitUp) 取涨停名单 → /research/scan(language: pine) 批量扫描；语法错回 422', async () => {
    const asOf = '2025-10-09'
    const limitUpBars: ScanBar[] = [
      {
        time: Date.parse('2025-10-08T00:00:00Z'),
        open: 9.8,
        high: 10.0,
        low: 9.7,
        close: 10.0,
        volume: 10_000,
        amount: 100_000,
        prevClose: 9.8,
      },
      {
        time: Date.parse('2025-10-09T00:00:00Z'),
        open: 11.0,
        high: 11.0,
        low: 11.0,
        close: 11.0,
        volume: 20_000,
        amount: 220_000,
        prevClose: 10.0,
      },
    ]
    const archive: DailyArchive = {
      universe: async () => ({ ok: true, asOf, members: [{ symbol: '004998.XSHE', name: '深主板样本' }] }),
      bars: async () => ({ ok: true, asOf, bars: limitUpBars, prevClose: 10.0, gaps: 0 }),
    }
    const token = generateToken()
    const clock = createManualClock(SIM_EPOCH + 3 * 3_600_000 + 30_000)
    const sim = simAdapter()
    const adapter = {
      ...sim,
      open: (at: typeof clock) => ({
        ...sim.open(at),
        dailyArchive: archive,
        query: async (): Promise<DatasetTable> => ({
          dataset: 'cn.limitUp',
          asOf: Date.parse('2025-10-09T07:00:00Z'),
          availableAt: Date.parse('2025-10-09T07:00:00Z'),
          source: { provider: 'sim', fallback: false },
          rows: [{ symbol: '004998.XSHE', name: '深主板样本' }],
        }),
      }),
    }
    const scope = createScope([adapter], clock)
    const service = createService({
      token,
      allowedOrigins: [ORIGIN],
      version: '0',
      hub: { scope: () => scope },
      research: createScriptRunner(),
    })
    running.push(service)
    const port = await service.listen(0)
    const post = async (path: string, body: unknown) => {
      const reply = await send({
        port,
        path,
        method: 'POST',
        headers: { ...goodHeaders(port, ORIGIN, token), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> }
    }

    const uni = await post('/research/universe', {
      dataSource: SIM_SOURCE_ID,
      universe: { kind: 'limitUp', asset: 'stock' },
      asOf,
    })
    expect(uni.status).toBe(200)
    expect(uni.body).toMatchObject({ ok: true, members: [{ symbol: '004998.XSHE', name: '深主板样本' }] })

    const members = uni.body.members as { symbol: string; name: string | null }[]
    const scan = await post('/research/scan', {
      language: 'pine',
      source: PINE_LIMIT_UP,
      interval: 'D',
      asOf,
      symbols: members.map((member) => ({ source: SIM_SOURCE_ID, ...member })),
    })
    expect(scan.status).toBe(200)
    expect(scan.body.outputs).toMatchObject([{ title: 'Limit up' }])
    expect(scan.body.rows).toMatchObject([
      { symbol: '004998.XSHE', name: '深主板样本', values: [11], previous: [null], basics: { limitStreak: 1 } },
    ])

    const invalid = await post('/research/scan', {
      language: 'pine',
      source: '//@version=6\nstrategy("Bad")\nplot(unknown_var)',
      interval: 'D',
      asOf,
      symbols: [{ source: SIM_SOURCE_ID, symbol: '004998.XSHE' }],
    })
    expect(invalid.status).toBe(422)
    expect(invalid.body).toMatchObject({ error: 'script', message: expect.stringMatching(/L3:/) })

    const badInputs = await post('/research/scan', {
      language: 'pine',
      source: PINE_LIMIT_UP,
      inputs: { bad: { nested: true } },
      interval: 'D',
      symbols: [{ source: SIM_SOURCE_ID, symbol: '004998.XSHE' }],
    })
    expect(badInputs.status).toBe(400)
  })
})
