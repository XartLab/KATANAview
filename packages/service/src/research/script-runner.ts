// SPDX-License-Identifier: AGPL-3.0-only
import { Worker } from 'node:worker_threads'
import type { StrategyIntent } from '@katanaview/script'

// 服务这一头跑脚本（决策记录 2026-11-15「脚本策略接口」）：一个 Worker 线程（script-thread.ts）挨个跑；编译好开始跑以后超过 RUN_TIMEOUT 没交回，
// 就整个结束这个线程，在等的都按超时失败，下次用到时重建（同浏览器的 analysis/script/client.ts）。线程里死循环也卡不住服务的主线程。

/** 一次运行的上限：同决策记录 0036 浏览器里的 2 秒（10 万根 EMA 实测 19 ms，留足余量）。 */
export const RUN_TIMEOUT = 2000
/** 第一次要加载编译器、编译源码：编译（不算运行）最多等这么久（起步值，待定：0036 实测编译 376 ms，冷加载编译器另算；测量票 #2017）。 */
export const COMPILE_TIMEOUT = 30_000

export type ThreadRun = { id: number; source: string; bars: Float64Array; slots: number; inputs: Float64Array }
export type ThreadReply =
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; outputs: Float64Array[]; intents: StrategyIntent[] }
  | { type: 'error'; id: number; error: string }

export type ScriptRun = { ok: true; outputs: Float64Array[]; intents: StrategyIntent[] } | { ok: false; error: string }

export type ScriptRunner = {
  run(source: string, bars: Float64Array, slots: number, inputs: Float64Array): Promise<ScriptRun>
  close(): Promise<void>
}

type Pending = { resolve: (result: ScriptRun) => void; timer: ReturnType<typeof setTimeout> }

export function createScriptRunner(options: { runTimeout?: number; compileTimeout?: number } = {}): ScriptRunner {
  const runTimeout = options.runTimeout ?? RUN_TIMEOUT
  const compileTimeout = options.compileTimeout ?? COMPILE_TIMEOUT
  let thread: Worker | null = null
  let next = 1
  const pending = new Map<number, Pending>()

  const settle = (id: number, result: ScriptRun) => {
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
    const created = new Worker(new URL('./script-thread.ts', import.meta.url))
    created.on('message', (message: ThreadReply) => {
      if (message.type === 'started') {
        const item = pending.get(message.id)
        if (!item) return
        clearTimeout(item.timer)
        item.timer = setTimeout(() => kill(`timeout: ran over ${runTimeout} ms`), runTimeout)
      } else if (message.type === 'result')
        settle(message.id, { ok: true, outputs: message.outputs, intents: message.intents })
      else settle(message.id, { ok: false, error: message.error })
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

  return {
    run: (source, bars, slots, inputs) =>
      new Promise((resolve) => {
        const id = next++
        const timer = setTimeout(() => kill(`timeout: compile over ${compileTimeout} ms`), compileTimeout)
        pending.set(id, { resolve, timer })
        const job: ThreadRun = { id, source, bars, slots, inputs }
        ensure().postMessage(job)
      }),
    close: async () => {
      const current = thread
      thread = null
      for (const id of pending.keys()) settle(id, { ok: false, error: 'closed' })
      await current?.terminate()
    },
  }
}
