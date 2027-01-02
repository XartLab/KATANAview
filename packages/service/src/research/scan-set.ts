// SPDX-License-Identifier: AGPL-3.0-only
import { ashareDailyBasics, hasNativeEngine } from '@katanaview/data-engine'
import { limitStreaks } from '@katanaview/market/cn-limit-streak'
import type { PineEngine } from '@katanaview/pine-wasm'
import type { ScanBar, ScanMember } from './market-data.ts'
import { loadPineEngine, runPineScan, type PineScanJob, type PineScanOutputMeta } from './pine-scan.ts'
import { packBars, type ScriptRunner } from './script-runner.ts'

// 「对一个品种集合跑脚本，返回行」的服务端入口（#2170；M4 #2370 的免代码公式选股、股票池拿它当算力，不要绕过它另起一套）。
// 调用方给：脚本（编译好的源码、输出槽数、参数，或 Pine 源码）、成员名单、取每个成员 K 线的函数；这里管并发取数、挨个跑脚本、把每个成员的最后两根输出与最后一根行情收成一行。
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
      /** 日线基础读数（#2846）：只有日线扫描才有。 */
      basics?: ScanBasics
    }
  | { symbol: string; name: string | null; error: string; message?: string }

/**
 * 最后一根上的日线基础读数（涨幅、量比、RSI 在数据层 ashare/basics.rs，连板数在市场包 cn-limit-streak.ts）：算不了是 null，不拿 0 顶。
 * 涨幅是小数（0.05 是 5%）；limitStreak 是到这一根为止连续涨停的天数，这只票没有涨跌停规则（不是 A 股）是 null。
 */
export type ScanBasics = {
  momentum5: number | null
  momentum20: number | null
  volumeRatio5: number | null
  rsi14: number | null
  limitStreak: number | null
  /** 没有原生数据层（没编）：前四项算不了，不是数据不够。 */
  noEngine?: true
}

/** 一只票在某一刻的涨跌幅（百分数，null 是那天不设）与最小价位；不是 A 股、没有涨跌停规则是 null。 */
export type LimitRuleOf = (member: ScanMember, time: number) => { percent: number | null; tickSize: number } | null

export type LoadedBars =
  | { ok: true; bars: readonly ScanBar[]; prevClose?: number | null; gaps?: number }
  | { ok: false; error: string; message?: string }

type ScanCommonOptions = {
  members: readonly ScanMember[]
  load: (member: ScanMember, signal: AbortSignal) => Promise<LoadedBars>
  concurrency?: number
  signal?: AbortSignal
  /** 给了就算日线基础读数（只在日线扫描时给）：连板数按它取每根的涨跌幅。 */
  basics?: { limitRule: LimitRuleOf }
}

export type ScanSetOptions = ScanCommonOptions & {
  runner: ScriptRunner
  job: { source: string; slots: number; inputs: Float64Array }
}

export type ScanSetResult = { ok: true; rows: ScanOutRow[] } | { ok: false; scriptError: string }

type ScanPineSetOptions = ScanCommonOptions & {
  job: PineScanJob
  engine?: PineEngine
}

type ScanPineSetResult =
  | { ok: true; rows: ScanOutRow[]; outputs: PineScanOutputMeta[] }
  | { ok: false; scriptError: string }

type BarEvalResult =
  | { ok: true; values: (number | null)[]; previous: (number | null)[] }
  | { ok: false; error: string }

const valueAt = (column: Float64Array, index: number): number | null => {
  const value = index >= 0 ? column[index] : undefined
  return value === undefined || Number.isNaN(value) ? null : value
}

async function runScanLoop(
  options: ScanCommonOptions,
  evaluate: (member: ScanMember, bars: readonly ScanBar[]) => Promise<BarEvalResult>,
): Promise<ScanSetResult> {
  const { members, load } = options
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
      const run = await evaluate(member, bars)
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
        values: run.values,
        previous: run.previous,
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
        ...(options.basics ? { basics: basicsOf(member, bars, loaded.prevClose, options.basics.limitRule) } : {}),
      }
    }
  }

  const count = Math.max(1, Math.min(options.concurrency ?? DEFAULT_FETCH_CONCURRENCY, members.length))
  await Promise.all(Array.from({ length: count }, worker))
  if (scriptError !== null) return { ok: false, scriptError }
  return { ok: true, rows: rows.filter((row): row is ScanOutRow => row !== undefined) }
}

export async function scanSet(options: ScanSetOptions): Promise<ScanSetResult> {
  const { runner, job } = options
  return runScanLoop(options, async (_member, bars) => {
    const run = await runner.run(job.source, packBars(bars), job.slots, job.inputs)
    if (!run.ok) return { ok: false, error: run.error }
    const last = bars.length - 1
    return {
      ok: true,
      values: run.outputs.map((column) => valueAt(column, last)),
      previous: run.outputs.map((column) => valueAt(column, last - 1)),
    }
  })
}

export async function scanPineSet(options: ScanPineSetOptions): Promise<ScanPineSetResult> {
  const engine = options.engine ?? (await loadPineEngine())
  let outputs: PineScanOutputMeta[] | null = null
  const result = await runScanLoop(options, async (member, bars) => {
    const run = runPineScan(engine, options.job, member, bars)
    if (!run.ok) return { ok: false, error: run.error }
    outputs ??= run.outputs
    return { ok: true, values: run.values, previous: run.previous }
  })
  if (!result.ok) return result
  return { ok: true, rows: result.rows, outputs: outputs ?? [] }
}

/**
 * 由这一段日线算最后一根的基础读数。缺口（gapBefore）在序列里摆一个 null：跨过它的窗口没有数、RSI 重新起算、连板断开；
 * 缺了几天都只摆一个，不影响不跨缺口的窗口。前收用 K 线自带的交易所口径前收，最后一根用取数时给的（存档的昨收）。
 */
export function basicsOf(
  member: ScanMember,
  bars: readonly ScanBar[],
  lastPrevClose: number | null | undefined,
  limitRule: LimitRuleOf,
): ScanBasics {
  const closes: (number | null)[] = []
  const volumes: (number | null)[] = []
  const prevs: (number | null)[] = []
  const times: (number | null)[] = []
  bars.forEach((bar, index) => {
    if (bar.gapBefore && index > 0) {
      closes.push(null)
      volumes.push(null)
      prevs.push(null)
      times.push(null)
    }
    closes.push(bar.close)
    volumes.push(bar.volume)
    prevs.push(index === bars.length - 1 && lastPrevClose != null ? lastPrevClose : (bar.prevClose ?? null))
    times.push(bar.time)
  })
  const last = closes.length - 1
  // 涨跌幅按日期分层（ST、注册制改革那天）：两头一样就整段用它，不逐根查规则表（同 ashare/index.ts 的做法）。
  const head = limitRule(member, bars[0]!.time)
  const tail = limitRule(member, bars[bars.length - 1]!.time)
  let limitStreak: number | null = null
  if (head && tail) {
    const percents = times.map((time) =>
      time === null ? null : head.percent === tail.percent ? tail.percent : (limitRule(member, time)?.percent ?? null),
    )
    limitStreak = limitStreaks(closes, percents, tail.tickSize, prevs).up[last] ?? null
  }
  if (!hasNativeEngine())
    return { momentum5: null, momentum20: null, volumeRatio5: null, rsi14: null, limitStreak, noEngine: true }
  const column = (values: readonly (number | null)[]) => Float64Array.from(values, (value) => value ?? Number.NaN)
  const got = ashareDailyBasics(column(closes), column(volumes), column(prevs))
  const at = (values: Float64Array) => (Number.isNaN(values[last]!) ? null : values[last]!)
  return {
    momentum5: at(got.momentum5),
    momentum20: at(got.momentum20),
    volumeRatio5: at(got.volumeRatio5),
    rsi14: at(got.rsi14),
    limitStreak,
  }
}
