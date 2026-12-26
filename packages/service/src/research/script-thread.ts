// SPDX-License-Identifier: AGPL-3.0-only
import { parentPort } from 'node:worker_threads'
import { findBreakEven, runBacktest, runSplit } from '@katanaview/execution/backtest'
import type { StrategyBar } from '@katanaview/execution/strategy'
import { segmentStats } from '@katanaview/market/backtest-stats'
import { BAR_FIELDS, type StrategyIntent } from '@katanaview/script'
import type { ThreadReply, ThreadRun } from './script-runner.ts'

// 服务里跑脚本的 Worker 线程（决策记录 2026-11-15「脚本策略接口」）：跟浏览器的脚本 Worker（src/script-worker.ts）用同一份运行时 @katanaview/script。
// 回测时模拟成交（执行包的 simulateStrategy）也在这里跑，受同一个超时管住。编译结果按源码缓存；跑超时由主线程整个结束这个线程（死循环停不下来，只能这样），见 script-runner.ts。

// 运行时的类型里有 WebAssembly 的命名空间，服务的类型环境（lib ES2023 + @types/node）里没有它：按出处字符串动态引入、只写这里用到的形状，
// 不让服务的类型检查去读 engine.ts。真实的形状见 packages/script/src/engine.ts（compileScript、runScript）。
type CompileResult = { ok: true; module: unknown } | { ok: false; error: string }
type Engine = {
  compileScript(source: string): Promise<CompileResult>
  runScript(
    module: unknown,
    bars: Float64Array,
    slots: number,
    inputs: Float64Array,
  ): { outputs: Float64Array[]; intents: StrategyIntent[] }
}
const ENGINE = '@katanaview/script/engine'

const port = parentPort!
const engine = import(ENGINE) as Promise<Engine>
const compiled = new Map<string, Promise<CompileResult>>()
/** 编译缓存最多存几份（起步值，待定，#2017）：改一次脚本就多一份，超了丢最早的。 */
const MAX_COMPILED = 32

port.on('message', async (job: ThreadRun) => {
  const { compileScript, runScript } = await engine
  let result = compiled.get(job.source)
  if (!result) {
    result = compileScript(job.source)
    compiled.set(job.source, result)
    if (compiled.size > MAX_COMPILED) compiled.delete(compiled.keys().next().value as string)
  }
  const module = await result
  const reply = (message: ThreadReply) => port.postMessage(message)
  if (!module.ok) return reply({ type: 'error', id: job.id, error: module.error })
  reply({ type: 'started', id: job.id })
  const began = performance.now()
  try {
    const { outputs, intents } = runScript(module.module, job.bars, job.slots, job.inputs)
    if (!job.strategy) return reply({ type: 'result', id: job.id, outputs, intents })
    const bars: StrategyBar[] = []
    for (let at = 0; at + BAR_FIELDS <= job.bars.length; at += BAR_FIELDS) {
      const [time, open, high, low, close, volume] = job.bars.subarray(at, at + BAR_FIELDS)
      bars.push({ time: time!, open: open!, high: high!, low: low!, close: close!, volume: volume! })
    }
    reply({ type: 'simulating', id: job.id })
    if (job.breakEven)
      return reply({ type: 'break-even', id: job.id, breakEven: findBreakEven(bars, intents, job.strategy) })
    if (!job.stats) return reply({ type: 'backtest', id: job.id, result: runBacktest(bars, intents, job.strategy) })
    const { split, wholeFunding, ...basis } = job.stats
    const { initialCapital } = job.strategy
    const times = bars.map((bar) => bar.time)
    const run = runSplit(bars, intents, job.strategy, split, wholeFunding)
    const all = { times, initialCapital, equity: run.whole.equity, trades: run.whole.trades }
    const [whole, inSample, outSample] = [
      segmentStats(all, 0, bars.length, basis),
      segmentStats({ ...all, equity: run.inSample.equity, trades: run.inSample.trades }, 0, split, basis),
      segmentStats(all, split, bars.length, basis),
    ]
    const missing = (['inSample', 'whole'] as const).find((part) => run[part].funding?.kind === 'missing')
    const short = missing ? { fundingShort: missing } : {}
    reply({ type: 'stats', id: job.id, stats: { ms: performance.now() - began, whole, inSample, outSample, ...short } })
  } catch (error) {
    reply({ type: 'error', id: job.id, error: error instanceof Error ? error.message : String(error) })
  }
})
