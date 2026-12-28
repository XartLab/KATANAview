// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestSettings } from '@katanaview/execution/backtest'
import { availableParallelism } from 'node:os'
import { createScriptRunner, type ScriptRunner, type StatsRun } from './script-runner.ts'
import type { StatsOptions } from './split-stats.ts'

// 参数优化（#1105，决策记录 0065）：同一段 K 线、同一份脚本，每组参数各跑一次回测。跟单次回测走同一条路
//（script-thread.ts 里 runScript → simulateStrategy），只是线程里就地算好读数交回，不把每组的权益和成交都传出来。
// 自己开几个线程，不占图上回测与扫描用的那一个；跑完或取消就结束线程，把内存还回去。

/**
 * 一次最多几组。依据：2026-12-26 本机（16 线程）2 万根均线交叉每组 126 ms，4 线程合每组 60 ms，1000 组约一分钟；
 * 多的一组是现在用的参数，它不在范围里时页面把它一起送来当对照。
 */
export const MAX_COMBOS = 1001
/** 几个线程一起跑。依据：同一次实测，1、4、8、15 线程合每组 126、60、42、36 ms，每个线程约 150 MB 内存，过了 4 个内存翻倍只快三成。 */
export const OPTIMIZE_THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)))

export type OptimizeJob = {
  source: string
  bars: Float64Array
  slots: number
  combos: readonly Float64Array[]
  strategy: BacktestSettings
  stats: StatsOptions
}

/** 同一时间只跑一次优化，后来的排队：两个窗口一起点，线程数不翻倍。 */
let tail: Promise<unknown> = Promise.resolve()

export async function optimize(
  job: OptimizeJob,
  signal: AbortSignal,
  on: { start: (threads: number) => void; row: (index: number, run: StatsRun) => void },
  createRunner: () => ScriptRunner = createScriptRunner,
): Promise<void> {
  const before = tail
  let release = () => {}
  tail = new Promise<void>((resolve) => (release = resolve))
  await before
  try {
    if (signal.aborted) return
    const runners = Array.from({ length: Math.min(OPTIMIZE_THREADS, job.combos.length) }, () => createRunner())
    // 取消：线程整个结束，正在跑的那几组也不等。
    const stop = () => runners.forEach((runner) => void runner.close())
    signal.addEventListener('abort', stop, { once: true })
    try {
      on.start(runners.length)
      let next = 0
      await Promise.all(
        runners.map(async (runner) => {
          while (next < job.combos.length && !signal.aborted) {
            const index = next++
            const run = await runner.stats(job.source, job.bars, job.slots, job.combos[index]!, job.strategy, job.stats)
            if (!signal.aborted) on.row(index, run)
          }
        }),
      )
    } finally {
      signal.removeEventListener('abort', stop)
      await Promise.all(runners.map((runner) => runner.close()))
    }
  } finally {
    release()
  }
}
