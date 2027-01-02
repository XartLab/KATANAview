// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadNativePineEngine, type PineNativeEngine, type PineSweepCell } from '@katanaview/pine-engine'
import { loadPine, type PineBar, type PineStrategy } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { runPineSweep, type PineSweepRequest } from './pine-sweep.ts'

const wasm = readFileSync(new URL('../../../pine-wasm/wasm/pine.wasm', import.meta.url))

function sampleBars(count: number): { packed: Float64Array; tuples: PineBar[] } {
  let seed = 20270102
  const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let price = 100
  const packed = new Float64Array(count * 6)
  const tuples: PineBar[] = []
  for (let i = 0; i < count; i++) {
    const open = price
    const close = Math.max(5, open * (1 + (next() - 0.495) * 0.03))
    const high = Math.max(open, close) * (1 + next() * 0.008)
    const low = Math.max(1, Math.min(open, close) * (1 - next() * 0.008))
    const time = 1_700_000_000_000 + i * 3_600_000
    const volume = 500 + next() * 1500
    price = close
    packed.set([time, open, high, low, close, volume], i * 6)
    tuples.push([time, open, high, low, close, volume])
  }
  return { packed, tuples }
}

/** 与 src/analysis/pine/sweep-cell.ts 完全同构的平仓统计。 */
function wasmSweepCell(strategy: PineStrategy | null | undefined): PineSweepCell | null {
  if (!strategy) return null
  let net = 0
  let peak = 0
  let drawdown = 0
  let trades = 0
  for (const trade of strategy.trades) {
    if (trade.exit_bar === null) continue
    trades++
    net += trade.profit
    peak = Math.max(peak, net)
    drawdown = Math.min(drawdown, net - peak)
  }
  return { net, trades, drawdown }
}

const sampleRequest = (): PineSweepRequest => ({
  bars: Float64Array.from([1_700_000_000_000, 100, 102, 99, 101, 10]),
  intervalMs: 60_000,
  tick: 0.01,
  sources: ['//@version=6\nstrategy("S")'],
  jobs: [
    { sourceIndex: 0, inputs: { in_0: 5 } },
    { sourceIndex: 0, inputs: { in_0: 10 } },
    { sourceIndex: 0, inputs: { in_0: 15 } },
  ],
  order: [2, 0, 1],
})

describe('runPineSweep', () => {
  it('原生模块未就绪时返回 unavailable', async () => {
    const controller = new AbortController()
    const outcome = await runPineSweep(
      sampleRequest(),
      controller.signal,
      { start: () => {}, cell: () => {} },
      () => null,
    )
    expect(outcome).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('KATANA_PINE_SWEEP_NATIVE=off 时静默停用原生模块', () => {
    const prev = process.env.KATANA_PINE_SWEEP_NATIVE
    try {
      process.env.KATANA_PINE_SWEEP_NATIVE = 'off'
      expect(loadNativePineEngine()).toBeNull()
    } finally {
      if (prev === undefined) delete process.env.KATANA_PINE_SWEEP_NATIVE
      else process.env.KATANA_PINE_SWEEP_NATIVE = prev
    }
  })

  it('按 order 分块流式输出并在中止时触发取消令牌', async () => {
    let cancelled = false
    const fakeEngine: PineNativeEngine = {
      probeCuda: () => ({ compiledWithCuda: false, cudaAvailable: false }),
      createCancelToken: () => ({
        cancel: () => {
          cancelled = true
        },
        isCancelled: () => cancelled,
      }),
      createSweepSession: async () => ({
        backendHint: () => 'flat_ir_cpu',
        deviceName: () => null,
        recommendedChunkSize: () => 2,
        runChunk: async (indices) => ({
          backend: 'flat_ir_cpu',
          items: indices.map((index) => ({
            index,
            cell: { net: index * 10, trades: index + 1, drawdown: -index },
          })),
          cancelled,
        }),
      }),
    }

    const controller = new AbortController()
    const seen: { index: number; cell: PineSweepCell | null }[] = []
    let backend = ''
    const outcome = await runPineSweep(
      sampleRequest(),
      controller.signal,
      {
        start: (info) => {
          backend = info.backend
        },
        cell: (index, cell) => {
          seen.push({ index, cell })
          if (seen.length === 2) controller.abort()
        },
      },
      () => fakeEngine,
    )
    expect(outcome).toEqual({ ok: true })
    expect(backend).toBe('flat_ir_cpu')
    expect(cancelled).toBe(true)
    expect(seen.map((item) => item.index)).toEqual([2, 0])
  })

  it('原生多线程引擎与浏览器 WASM 在手续费、滑点、资金设置及多源码字面量网格下逐格一致', async () => {
    const native = loadNativePineEngine()
    // 未编译 .node 原生产物的环境跳过原生对账，CI 中由 native 任务先构建并注入该产物。
    if (!native) return

    const pine = await loadPine(wasm)
    const { packed, tuples } = sampleBars(220)
    const intervalMs = 3_600_000
    const tick = 0.01

    const cases: {
      name: string
      sources: string[]
      jobs: { sourceIndex: number; inputs: Record<string, number> }[]
    }[] = [
      {
        name: 'percent 手续费 + 滑点 + 资金与仓位占比',
        sources: [
          `//@version=6
strategy("CostPercent", overlay = true, initial_capital = 25000, default_qty_type = strategy.percent_of_equity, default_qty_value = 50, commission_type = strategy.commission.percent, commission_value = 0.08, slippage = 2)
fast = input.int(4, "f")
slow = input.int(12, "s")
if ta.crossover(ta.ema(close, fast), ta.ema(close, slow))
    strategy.entry("L", strategy.long)
if ta.crossunder(ta.ema(close, fast), ta.ema(close, slow))
    strategy.entry("S", strategy.short)`,
        ],
        jobs: [3, 5, 8, 12, 16].flatMap((fast) =>
          [10, 15, 22, 30, 40].map((slow) => ({ sourceIndex: 0, inputs: { in_0: fast, in_1: slow } })),
        ),
      },
      {
        name: 'cash_per_order + cash_per_contract + 字面量改写多源码',
        sources: [
          `//@version=6
strategy("CashOrder", overlay = true, initial_capital = 15000, default_qty_type = strategy.percent_of_equity, default_qty_value = 40, commission_type = strategy.commission.cash_per_order, commission_value = 4.5, slippage = 1)
n = input.int(3, "f")
if ta.crossover(ta.ema(close, n), ta.ema(close, 10))
    strategy.entry("L", strategy.long)
if ta.crossunder(ta.ema(close, n), ta.ema(close, 10))
    strategy.entry("S", strategy.short)`,
          `//@version=6
strategy("CashContract", overlay = true, initial_capital = 10000, default_qty_type = strategy.fixed, default_qty_value = 4, commission_type = strategy.commission.cash_per_contract, commission_value = 0.25, slippage = 2)
n = input.int(3, "f")
if ta.crossover(ta.ema(close, n), ta.ema(close, 14))
    strategy.entry("L", strategy.long)
if ta.crossunder(ta.ema(close, n), ta.ema(close, 14))
    strategy.entry("S", strategy.short)`,
        ],
        jobs: [0, 1].flatMap((sourceIndex) => [2, 4, 6, 9].map((n) => ({ sourceIndex, inputs: { in_0: n } }))),
      },
      {
        name: '运行时错误统一返回 null',
        sources: [
          `//@version=6
strategy("Err", overlay = true)
runtime.error("停")
n = input.int(3, "f")
if ta.crossover(ta.ema(close, n), ta.ema(close, 8))
    strategy.entry("L", strategy.long)`,
        ],
        jobs: [
          { sourceIndex: 0, inputs: { in_0: 3 } },
          { sourceIndex: 0, inputs: { in_0: 5 } },
        ],
      },
    ]

    for (const testCase of cases) {
      const order = testCase.jobs.map((_, index) => index)
      const got = new Map<number, PineSweepCell | null>()
      const outcome = await runPineSweep(
        {
          bars: packed,
          intervalMs,
          tick,
          sources: testCase.sources,
          jobs: testCase.jobs,
          order,
        },
        new AbortController().signal,
        {
          start: () => {},
          cell: (index, cell) => got.set(index, cell),
        },
        () => native,
      )
      expect(outcome, testCase.name).toEqual({ ok: true })
      expect(got.size, testCase.name).toBe(testCase.jobs.length)

      for (let i = 0; i < testCase.jobs.length; i++) {
        const job = testCase.jobs[i]!
        const wasmRes = pine.run({
          source: testCase.sources[job.sourceIndex]!,
          bars: tuples,
          intervalMs,
          ticker: 'SIM1',
          tick,
          inputs: job.inputs,
        })
        const expected = wasmRes.ok ? wasmSweepCell(wasmRes.strategy) : null
        const actual = got.get(i) ?? null
        if (expected === null) {
          expect(actual, `${testCase.name} #${i}`).toBeNull()
        } else {
          expect(actual, `${testCase.name} #${i}`).not.toBeNull()
          expect(actual!.trades, `${testCase.name} #${i} trades`).toBe(expected.trades)
          expect(Math.abs(actual!.net - expected.net), `${testCase.name} #${i} net`).toBeLessThanOrEqual(1e-7)
          expect(Math.abs(actual!.drawdown - expected.drawdown), `${testCase.name} #${i} drawdown`).toBeLessThanOrEqual(
            1e-7,
          )
        }
      }
    }
  })

  it('729 份源码异步编译不阻塞 JS 主线程（实测事件循环最长停顿）', async () => {
    const native = loadNativePineEngine()
    if (!native) return

    const { packed } = sampleBars(120)
    const sources = Array.from({ length: 729 }, (_, idx) => {
      const fast = 2 + (idx % 27)
      const slow = 10 + Math.floor(idx / 27) * 2
      return `//@version=6
strategy("S${idx}", overlay = true, initial_capital = 10000)
if ta.crossover(ta.ema(close, ${fast}), ta.ema(close, ${slow}))
    strategy.entry("L", strategy.long)
if ta.crossunder(ta.ema(close, ${fast}), ta.ema(close, ${slow}))
    strategy.entry("S", strategy.short)`
    })

    const intervalMs = 2
    let lastTick = performance.now()
    let maxStallMs = 0
    let ticks = 0
    const timer = setInterval(() => {
      const now = performance.now()
      const lag = Math.max(0, now - lastTick - intervalMs)
      if (lag > maxStallMs) maxStallMs = lag
      lastTick = now
      ticks++
    }, intervalMs)

    const start = performance.now()
    const cancel = native.createCancelToken()
    const pending = native.createSweepSession(packed, 3_600_000, 0.01, sources, false, cancel)
    const syncCallMs = performance.now() - start
    const session = await pending
    const totalMs = performance.now() - start
    clearInterval(timer)

    const summary = [
      `sync_call=${syncCallMs.toFixed(2)}ms`,
      `total=${totalMs.toFixed(1)}ms`,
      `max_main_thread_stall=${maxStallMs.toFixed(2)}ms`,
      `ticks=${ticks}`,
    ].join(', ')
    console.info(`[pine-sweep] 729-source async compile: ${summary}`)
    expect(session.backendHint()).toBe('flat_ir_cpu')
    // 异步编译期间事件循环持续推进，主线程同步调用与事件循环停顿均远低于同步编译 729 份源码的阻塞时长。
    expect(syncCallMs).toBeLessThan(100)
    expect(maxStallMs).toBeLessThan(200)
  })

  it('原生任务抛出错误后不锁死后续扫描队列', async () => {
    let calls = 0
    const flakyEngine: PineNativeEngine = {
      probeCuda: () => ({ compiledWithCuda: false, cudaAvailable: false }),
      createCancelToken: () => ({ cancel: () => {}, isCancelled: () => false }),
      createSweepSession: async () => {
        calls++
        if (calls === 1) throw new Error('pine-engine internal panic: injected')
        return {
          backendHint: () => 'flat_ir_cpu',
          deviceName: () => null,
          recommendedChunkSize: () => 4,
          runChunk: async (indices) => ({
            backend: 'flat_ir_cpu',
            items: indices.map((index) => ({ index, cell: { net: 1, trades: 1, drawdown: 0 } })),
            cancelled: false,
          }),
        }
      },
    }

    await expect(
      runPineSweep(
        sampleRequest(),
        new AbortController().signal,
        { start: () => {}, cell: () => {} },
        () => flakyEngine,
      ),
    ).rejects.toThrow('pine-engine internal panic')

    const seen: number[] = []
    const outcome = await runPineSweep(
      sampleRequest(),
      new AbortController().signal,
      { start: () => {}, cell: (index) => seen.push(index) },
      () => flakyEngine,
    )
    expect(outcome).toEqual({ ok: true })
    expect(seen).toEqual([2, 0, 1])
  })
})
