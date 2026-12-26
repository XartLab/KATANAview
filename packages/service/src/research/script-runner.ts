// SPDX-License-Identifier: AGPL-3.0-only
import { Worker } from 'node:worker_threads'
import type { BacktestOutcome, BacktestSettings, BreakEven } from '@katanaview/execution/backtest'
import type { SegmentBasis, SegmentStats } from '@katanaview/market/backtest-stats'
import { BAR_FIELDS, type StrategyIntent } from '@katanaview/script'

// 服务这一头跑脚本（决策记录 2026-11-15「脚本策略接口」）：一个 Worker 线程（script-thread.ts）挨个跑；编译好开始跑以后超过 RUN_TIMEOUT 没交回，
// 就整个结束这个线程，在等的都按超时失败，下次用到时重建（同浏览器的 analysis/script/client.ts）。线程里死循环也卡不住服务的主线程。

/** 一次运行的上限：同决策记录 0036 浏览器里的 2 秒（10 万根 EMA 实测 19 ms，留足余量）。 */
export const RUN_TIMEOUT = 2000
/**
 * 脚本跑完、开始模拟成交以后另算的上限（起步值，待定）：撮合不会死循环，只防意外。2 万根、根根调仓实测一遍 0.8 秒（2026-12-26），找平衡点要十来遍。
 */
export const SIMULATE_TIMEOUT = 30_000
/** 第一次要加载编译器、编译源码：编译（不算运行）最多等这么久（起步值，待定：0036 实测编译 376 ms，冷加载编译器另算；测量票 #2017）。 */
export const COMPILE_TIMEOUT = 30_000

/** 线程的堆上限（起步值，待定，#2017）：编译器碰到病态源码吃内存时只死这个线程；脚本本身的内存另有 4 MiB 上限（0036）。 */
export const THREAD_HEAP_MB = 512

/** 参数优化要的读数怎么算（backtest-stats.ts 的 G1–G3）：split 是样本外从第几根开始。 */
export type StatsOptions = SegmentBasis & { split: number }
/** ms 是脚本加模拟成交用了多久，页面拿它估剩余时间。 */
export type RunStats = { ms: number; whole: SegmentStats; inSample: SegmentStats; outSample: SegmentStats }

/** strategy 给了：跑完脚本接着在线程里做模拟成交，交回 result（不交输出）；stats 也给了：只交回读数。 */
export type ThreadRun = {
  id: number
  source: string
  bars: Float64Array
  slots: number
  inputs: Float64Array
  strategy?: BacktestSettings
  stats?: StatsOptions
  /** 不要报告，只找平衡点。 */
  breakEven?: boolean
}
export type ThreadReply =
  | { type: 'started' | 'simulating'; id: number }
  | { type: 'result'; id: number; outputs: Float64Array[]; intents: StrategyIntent[] }
  | { type: 'backtest'; id: number; result: BacktestOutcome }
  | { type: 'break-even'; id: number; breakEven: BreakEven }
  | { type: 'stats'; id: number; stats: RunStats }
  | { type: 'error'; id: number; error: string }

export type ScriptRun = { ok: true; outputs: Float64Array[]; intents: StrategyIntent[] } | { ok: false; error: string }
export type BacktestRun = { ok: true; result: BacktestOutcome } | { ok: false; error: string }
export type BreakEvenRun = { ok: true; breakEven: BreakEven } | { ok: false; error: string }

export type StatsRun = { ok: true; stats: RunStats } | { ok: false; error: string }

export type ScriptRunner = {
  run(source: string, bars: Float64Array, slots: number, inputs: Float64Array): Promise<ScriptRun>
  backtest(
    source: string,
    bars: Float64Array,
    slots: number,
    inputs: Float64Array,
    strategy: BacktestSettings,
  ): Promise<BacktestRun>
  /** 跟 backtest 同一次运行，只交回读数。 */
  stats(
    source: string,
    bars: Float64Array,
    slots: number,
    inputs: Float64Array,
    strategy: BacktestSettings,
    stats: StatsOptions,
  ): Promise<StatsRun>
  /** 平衡点（backtest-run.ts 的 findBreakEven）。要跑好几遍，用另一个线程，不挡后面的回测；signal 中止就结束它。 */
  breakEven(
    source: string,
    bars: Float64Array,
    slots: number,
    inputs: Float64Array,
    strategy: BacktestSettings,
    signal: AbortSignal,
  ): Promise<BreakEvenRun>
  close(): Promise<void>
}

/** K 线排成脚本读的一长条（每根 BAR_FIELDS 个数）。 */
export function packBars(
  bars: readonly { time: number; open: number; high: number; low: number; close: number; volume: number }[],
): Float64Array {
  const out = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach((bar, index) =>
    out.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * BAR_FIELDS),
  )
  return out
}

type Settled = { ok: true; reply: ThreadReply } | { ok: false; error: string }
type Pending = { resolve: (result: Settled) => void; timer: ReturnType<typeof setTimeout> }

type RunnerOptions = { runTimeout?: number; compileTimeout?: number }

/** 一个线程和排着它的活。 */
function createThread(options: RunnerOptions) {
  const runTimeout = options.runTimeout ?? RUN_TIMEOUT
  const compileTimeout = options.compileTimeout ?? COMPILE_TIMEOUT
  let thread: Worker | null = null
  let next = 1
  const pending = new Map<number, Pending>()

  const settle = (id: number, result: Settled) => {
    const item = pending.get(id)
    if (!item) return
    clearTimeout(item.timer)
    pending.delete(id)
    item.resolve(result)
  }
  const kill = (error: string) => {
    void thread?.terminate()
    thread = null
    for (const id of pending.keys()) settle(id, { ok: false, error })
  }
  const ensure = (): Worker => {
    if (thread) return thread
    const created = new Worker(new URL('./script-thread.ts', import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: THREAD_HEAP_MB },
    })
    created.on('message', (message: ThreadReply) => {
      if (message.type === 'started' || message.type === 'simulating') {
        const item = pending.get(message.id)
        if (!item) return
        const limit = message.type === 'started' ? runTimeout : SIMULATE_TIMEOUT
        clearTimeout(item.timer)
        item.timer = setTimeout(() => kill(`timeout: ran over ${limit} ms`), limit)
      } else if (message.type === 'error') settle(message.id, { ok: false, error: message.error })
      else settle(message.id, { ok: true, reply: message })
    })
    created.on('error', (error) => kill(error.message || 'script thread failed'))
    created.on('exit', () => {
      if (thread === created) kill('script thread exited')
    })
    // 线程不拖住服务退出。
    created.unref()
    thread = created
    return created
  }

  const send = (job: Omit<ThreadRun, 'id'>) =>
    new Promise<Settled>((resolve) => {
      const id = next++
      const timer = setTimeout(() => kill(`timeout: compile over ${compileTimeout} ms`), compileTimeout)
      pending.set(id, { resolve, timer })
      const message: ThreadRun = { id, ...job }
      ensure().postMessage(message)
    })

  return {
    send,
    close: async () => {
      const current = thread
      thread = null
      for (const id of pending.keys()) settle(id, { ok: false, error: 'closed' })
      await current?.terminate()
    },
  }
}

export function createScriptRunner(options: RunnerOptions = {}): ScriptRunner {
  const main = createThread(options)
  const { send } = main
  let side: ReturnType<typeof createThread> | null = null
  return {
    run: async (source, bars, slots, inputs) => {
      const settled = await send({ source, bars, slots, inputs })
      if (!settled.ok) return settled
      return settled.reply.type === 'result'
        ? { ok: true, outputs: settled.reply.outputs, intents: settled.reply.intents }
        : { ok: false, error: 'unexpected reply' }
    },
    backtest: async (source, bars, slots, inputs, strategy) => {
      const settled = await send({ source, bars, slots, inputs, strategy })
      if (!settled.ok) return settled
      return settled.reply.type === 'backtest'
        ? { ok: true, result: settled.reply.result }
        : { ok: false, error: 'unexpected reply' }
    },
    stats: async (source, bars, slots, inputs, strategy, stats) => {
      const settled = await send({ source, bars, slots, inputs, strategy, stats })
      if (!settled.ok) return settled
      return settled.reply.type === 'stats'
        ? { ok: true, stats: settled.reply.stats }
        : { ok: false, error: 'unexpected reply' }
    },
    breakEven: async (source, bars, slots, inputs, strategy, signal) => {
      const runner = (side ??= createThread(options))
      const stop = () => {
        if (side === runner) side = null
        void runner.close()
      }
      signal.addEventListener('abort', stop, { once: true })
      const settled = await runner.send({ source, bars, slots, inputs, strategy, breakEven: true })
      signal.removeEventListener('abort', stop)
      if (!settled.ok) return settled
      return settled.reply.type === 'break-even'
        ? { ok: true, breakEven: settled.reply.breakEven }
        : { ok: false, error: 'unexpected reply' }
    },
    close: async () => {
      await Promise.all([main.close(), side?.close()])
    },
  }
}
