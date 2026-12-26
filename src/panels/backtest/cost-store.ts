// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import {
  research,
  type BacktestBreakEven,
  type BacktestRequest,
  type BacktestResult,
} from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { CostLevel } from '@katanaview/market/backtest-cost'
import { withCosts } from './optimize-model'

// 成本拨杆（#1105）的状态：按图上的策略图层各存一份，切页签回来还在。换品种就当没拨过，费率和一跳多大都跟着品种。
// base 是服务真跑出来的一份，拖动时的估算都从它起算；请求带 netRebalance，跟参数优化同一口径。

/** 行情变没变：末根没收盘时价格也在变，报告要跟着变，所以末根的价也算。 */
export const spanOf = ({ bars }: BacktestRequest) => {
  const last = bars.at(-1)
  return `${bars.length}:${bars[0]?.time}:${last && [last.time, last.open, last.high, last.low, last.close, last.volume]}`
}

export type FundingRow = readonly [time: number, rate: number]
/** 资金费历史：现货没有（none）。 */
export type FundingHistory = 'none' | 'loading' | 'failed' | readonly FundingRow[]

export type CostBase = {
  /** request 是图上那份，不带这里换的成本。 */
  run: StrategyRun
  request: BacktestRequest
  costs: CostLevel
  /** 按哪一份资金费历史跑的（fundingKey）。 */
  funding: string
  result: BacktestResult
}

export type CostEntry = {
  configKey: string
  /** 滑块现在的位置；null 是没拨过，照 startCosts。 */
  draft: CostLevel | null
  /** 松手时的位置，服务按它重跑。 */
  settled: CostLevel | null
  funding: boolean
  history: FundingHistory
  base: CostBase | null
  state: 'idle' | 'running' | { error: string }
  /** 平衡点跟成本无关，只在行情、策略或资金费变了才重找。 */
  breakEven: { funding: string; value: BacktestBreakEven | 'failed' } | null
}

const configOf = (run: StrategyRun) => JSON.stringify([run.symbol, run.configKey])
const blank = (configKey: string): CostEntry => ({
  configKey,
  draft: null,
  settled: null,
  funding: true,
  history: 'loading',
  base: null,
  state: 'idle',
  breakEven: null,
})

const EMPTY = blank('')
let entries: ReadonlyMap<string, CostEntry> = new Map()
const listeners = new Set<() => void>()

const entryIn = (all: ReadonlyMap<string, CostEntry>, run: StrategyRun) => {
  const entry = all.get(run.key)
  return entry?.configKey === configOf(run) ? entry : EMPTY
}
/** 策略参数、品种换了就从头来：结果和滑块位置都是给原来那份的。 */
export const costEntry = (run: StrategyRun): CostEntry => entryIn(entries, run)

export function updateCost(run: StrategyRun, change: Partial<CostEntry>) {
  const configKey = configOf(run)
  entries = new Map(entries).set(run.key, { ...costEntry(run), configKey, ...change })
  for (const listener of listeners) listener()
}

/** 图层还是这份策略：排着队或在路上的时候可能已经换了品种或参数，晚到的不写，不然会把新的那份清掉。 */
const isCurrent = (run: StrategyRun) => entries.get(run.key)?.configKey === configOf(run)

/**
 * OKX 永续普通用户（Lv1）的吃单费率，百分比。OKX 帮助中心「How are futures trading fees calculated on OKX?」
 * （www.okx.com/en-us/help/how-to-calculate-the-contract-transaction-fee，2026-12-26 查）：Lv1 taker 0.05%、maker 0.02%。
 */
const OKX_PERPETUAL_TAKER = 0.05

/** 没拨过时从哪儿起：脚本填了手续费就用它的，填 0 就是 0；没填的 OKX 永续先按普通用户吃单费率算，不拿零成本的结果给人看。 */
export function startCosts({
  symbol,
  request,
  commissionUnset,
}: Pick<StrategyRun, 'symbol' | 'request' | 'commissionUnset'>): CostLevel & { assumed: boolean } {
  const assumed = commissionUnset === true && symbol.endsWith('-PERP.OKX')
  return {
    commission: assumed ? OKX_PERPETUAL_TAKER : (request?.strategy.commission_percent ?? 0),
    slippage: request?.strategy.slippage_ticks ?? 0,
    assumed,
  }
}

export const sameCosts = (a: CostLevel, b: CostLevel) => a.commission === b.commission && a.slippage === b.slippage

/** 按松手时的成本该怎么跑：哪组成本、哪份资金费历史。关了资金费就跟没有一样。 */
export function wantedCosts(run: StrategyRun, entry: CostEntry) {
  const costs = entry.settled ?? startCosts(run)
  const rows = entry.funding && Array.isArray(entry.history) ? (entry.history as readonly FundingRow[]) : null
  return { costs, rows, funding: rows ? `${rows.length}:${rows.at(-1)?.[0]}` : 'off' }
}

/** 有自己的成本可换：A 股的费率是交易所规则定的，Pine 没有请求可重跑。 */
export const canCost = (run: StrategyRun) =>
  run.status.kind === 'done' && run.request !== undefined && !run.request.ashare

/**
 * 同一件事一次只跑一个。设置变了：断开重来。只是末根价格变了：等这一个跑完再跑最新的，
 * 不然两秒变一次的行情会让它永远跑不完。
 */
function createLane() {
  type Job = { settings: string; abort: AbortController; next: (() => Promise<void>) | null; done: Promise<void> }
  const jobs = new Map<string, Job>()
  const go = (key: string, settings: string, task: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    const now = jobs.get(key)
    if (now && now.settings === settings) {
      now.next = () => go(key, settings, task)
      return now.done
    }
    now?.abort.abort()
    const abort = new AbortController()
    const job: Job = { settings, abort, next: null, done: Promise.resolve() }
    jobs.set(key, job)
    job.done = task(abort.signal).then(() => {
      if (jobs.get(key) !== job) return
      jobs.delete(key)
      return job.next?.()
    })
    return job.done
  }
  return go
}
const reruns = createLane()
const searches = createLane()

const settingsOf = (run: StrategyRun, ...rest: unknown[]) => JSON.stringify([configOf(run), ...rest])
const withFunding = (request: BacktestRequest, rows: readonly FundingRow[] | null): BacktestRequest => {
  const { benchmark: _benchmark, ...rest } = request
  return { ...rest, netRebalance: true, ...(rows ? { funding: rows } : {}) }
}

/** 带着松手时的成本让服务重跑一遍，跑完替换 base。 */
export async function rerunCosts(run: StrategyRun): Promise<void> {
  const { request } = run
  if (!request) return
  const { costs, rows, funding } = wantedCosts(run, costEntry(run))
  updateCost(run, {})
  return reruns(run.key, settingsOf(run, costs.commission, costs.slippage, funding), async (signal) => {
    if (!isCurrent(run)) return
    updateCost(run, { state: 'running' })
    const reply = await research.backtest(withFunding(withCosts(request, costs), rows), signal)
    if (signal.aborted || !isCurrent(run)) return
    updateCost(
      run,
      reply.ok
        ? { state: 'idle', base: { run, request, costs, funding, result: reply.value } }
        : { state: { error: reply.message || reply.reason } },
    )
  })
}

/** 找平衡点：跟松手时的成本无关，资金费开没开要跟着。 */
export async function searchBreakEven(run: StrategyRun): Promise<void> {
  const { request } = run
  if (!request) return
  const { rows, funding } = wantedCosts(run, costEntry(run))
  updateCost(run, {})
  return searches(run.key, settingsOf(run, funding), async (signal) => {
    if (!isCurrent(run)) return
    const reply = await research.breakEven(withFunding(request, rows), signal)
    if (!signal.aborted && isCurrent(run))
      updateCost(run, { breakEven: { funding, value: reply.ok ? reply.value : 'failed' } })
  })
}

/** 一份策略按它自己的成本跑出来的报告；还没跑好是 running。不能换成本的原样交回。 */
export function settledReport(run: StrategyRun, entry: CostEntry): StrategyRun {
  if (!canCost(run)) return run
  const { base, state } = entry
  if (base) return { ...base.run, original: run, status: { kind: 'done', result: base.result } }
  return {
    ...run,
    status: typeof state === 'object' ? { kind: 'error', message: state.error } : { kind: 'running' },
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCostEntry(run: StrategyRun): CostEntry {
  const read = () => costEntry(run)
  return useSyncExternalStore(subscribe, read, read)
}

/** 每份策略各按自己的成本：看着哪个品种，别的品种的数都不变。 */
export function useSettledReports(runs: readonly StrategyRun[]): StrategyRun[] {
  const all = useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  )
  return runs.map((run) => settledReport(run, entryIn(all, run)))
}
