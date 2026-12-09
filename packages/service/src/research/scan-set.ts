// SPDX-License-Identifier: AGPL-3.0-only
import type { ScriptRunner } from './script-runner.ts'
import type { ScanBar, ScanMember } from './market-data.ts'
import { BAR_FIELDS } from '@katanaview/script'

// 「对一个品种集合跑脚本，返回行」的服务端入口（#2170；M4 #2370 的免代码公式选股、股票池拿它当算力，不要绕过它另起一套）。
// 调用方给：脚本（编译好的源码、输出槽数、参数）、成员名单、取每个成员 K 线的函数；这里管并发取数、挨个跑脚本、把每个成员的最后两根输出与最后一根行情收成一行。
// 一个成员取不到数据只让它自己那一行写原因（error），不拖住整张表；脚本编译不过或跑超时是整批都不成立，直接报（scriptError）。
// 并发：取数可以并行（上游慢、有网络往返），脚本在一个 Worker 线程里挨个跑（script-runner.ts），所以并发只是让「等数据」与「跑脚本」重叠。
// 起步值（待定，测量票 #2391）：DEFAULT_FETCH_CONCURRENCY = 8。

/** 取数并发的起步值（待定）：本机读存档几乎不用等，逐只问上游时一次 8 个在飞；真要定数要在真实上游上量（测量票 #2391：扫描并发、分批、超时、基准根数、无风险利率口径）。 */
export const DEFAULT_FETCH_CONCURRENCY = 8

export type ScanLast = {
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** 前收（交易所口径，存档给的）；数据源没给就用上一根的收盘，再没有是 null。 */
  prevClose: number | null
  amount: number | null
}

export type ScanOutRow =
  | {
      symbol: string
      name: string | null
      time: number
      values: (number | null)[]
      previous: (number | null)[]
      last: ScanLast
      /** 窗口里缺了几天（存档没存或那天没行情）；0 不写。 */
      gaps?: number
    }
  | { symbol: string; name: string | null; error: string; message?: string }

export type LoadedBars =
  | { ok: true; bars: readonly ScanBar[]; prevClose?: number | null; gaps?: number }
  | { ok: false; error: string; message?: string }

export type ScanSetOptions = {
  runner: ScriptRunner
  job: { source: string; slots: number; inputs: Float64Array }
  members: readonly ScanMember[]
  load: (member: ScanMember, signal: AbortSignal) => Promise<LoadedBars>
  concurrency?: number
  signal?: AbortSignal
}

export type ScanSetResult = { ok: true; rows: ScanOutRow[] } | { ok: false; scriptError: string }

const valueAt = (column: Float64Array, index: number): number | null => {
  const value = index >= 0 ? column[index] : undefined
  return value === undefined || Number.isNaN(value) ? null : value
}

function pack(bars: readonly ScanBar[]) {
  const out = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach((bar, index) =>
    out.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * BAR_FIELDS),
  )
  return out
}

export async function scanSet(options: ScanSetOptions): Promise<ScanSetResult> {
  const { runner, job, members, load } = options
  const rows: ScanOutRow[] = new Array(members.length)
  const controller = new AbortController()
  options.signal?.addEventListener('abort', () => controller.abort(), { once: true })
  let scriptError: string | null = null
  let next = 0

  async function worker() {
    while (scriptError === null && !controller.signal.aborted) {
      const at = next++
      if (at >= members.length) return
      const member = members[at]!
      const named = { symbol: member.symbol, name: member.name }
      let loaded: LoadedBars
      try {
        loaded = await load(member, controller.signal)
      } catch (error) {
        rows[at] = { ...named, error: 'bars', message: error instanceof Error ? error.message : String(error) }
        continue
      }
      if (!loaded.ok) {
        rows[at] = { ...named, error: loaded.error, ...(loaded.message ? { message: loaded.message } : {}) }
        continue
      }
      const { bars } = loaded
      if (bars.length === 0) {
        rows[at] = { ...named, error: 'no_bars' }
        continue
      }
      const run = await runner.run(job.source, pack(bars), job.slots, job.inputs)
      if (!run.ok) {
        scriptError = run.error
        controller.abort()
        return
      }
      const last = bars.length - 1
      const final = bars[last]!
      rows[at] = {
        ...named,
        time: final.time,
        values: run.outputs.map((column) => valueAt(column, last)),
        previous: run.outputs.map((column) => valueAt(column, last - 1)),
        last: {
          open: final.open,
          high: final.high,
          low: final.low,
          close: final.close,
          volume: final.volume,
          prevClose: loaded.prevClose !== undefined ? loaded.prevClose : (bars[last - 1]?.close ?? null),
          amount: final.amount,
        },
        ...(loaded.gaps ? { gaps: loaded.gaps } : {}),
      }
    }
  }

  const count = Math.max(1, Math.min(options.concurrency ?? DEFAULT_FETCH_CONCURRENCY, members.length))
  await Promise.all(Array.from({ length: count }, worker))
  if (scriptError !== null) return { ok: false, scriptError }
  return { ok: true, rows: rows.filter((row): row is ScanOutRow => row !== undefined) }
}
