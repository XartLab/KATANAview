// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { research, type BacktestRequest, type BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { CostLevel } from '@katanaview/market/backtest-cost'
import { withCosts } from './optimize-model'

// 成本拨杆（#1105）的状态：按图上的策略图层各存一份，切页签回来还在。换品种就当没拨过，费率和一跳多大都跟着品种。
// base 是服务真跑出来的一份，拖动时的估算都从它起算；请求带 netRebalance，跟参数优化同一口径。

/** 同一段行情：未收盘的那根每两秒变一次，不为它重跑，来了新 K 线、补了历史才跑。 */
export const spanOf = ({ bars }: BacktestRequest) => `${bars.length}:${bars[0]?.time}:${bars.at(-1)?.time}`

export type CostBase = { run: StrategyRun; request: BacktestRequest; costs: CostLevel; result: BacktestResult }

export type CostEntry = {
  configKey: string
  /** 滑块现在的位置；null 是没拨过，照 startCosts。 */
  draft: CostLevel | null
  /** 松手时的位置，服务按它重跑。 */
  settled: CostLevel | null
  funding: boolean
  base: CostBase | null
  state: 'idle' | 'running' | { error: string }
}

const configOf = (run: StrategyRun) => JSON.stringify([run.symbol, run.configKey])
const blank = (configKey: string): CostEntry => ({
  configKey,
  draft: null,
  settled: null,
  funding: true,
  base: null,
  state: 'idle',
})

const EMPTY = blank('')
let entries: ReadonlyMap<string, CostEntry> = new Map()
const listeners = new Set<() => void>()
const running = new Map<string, AbortController>()

/** 策略参数、品种换了就从头来：结果和滑块位置都是给原来那份的。 */
export function costEntry(run: StrategyRun): CostEntry {
  const entry = entries.get(run.key)
  return entry?.configKey === configOf(run) ? entry : EMPTY
}

export function updateCost(run: StrategyRun, change: Partial<CostEntry>) {
  const configKey = configOf(run)
  entries = new Map(entries).set(run.key, { ...costEntry(run), configKey, ...change })
  for (const listener of listeners) listener()
}

/**
 * OKX 永续普通用户（Lv1）的吃单费率，百分比。OKX 帮助中心「How are futures trading fees calculated on OKX?」
 * （www.okx.com/en-us/help/how-to-calculate-the-contract-transaction-fee，2026-12-26 查）：Lv1 taker 0.05%、maker 0.02%。
 */
const OKX_PERPETUAL_TAKER = 0.05

/** 没拨过时从哪儿起：脚本填了手续费就用它的；没填的 OKX 永续先按普通用户吃单费率算，不拿零成本的结果给人看。 */
export function startCosts({
  symbol,
  request,
}: Pick<StrategyRun, 'symbol' | 'request'>): CostLevel & { assumed: boolean } {
  const commission = request?.strategy.commission_percent ?? 0
  const assumed = commission === 0 && symbol.endsWith('-PERP.OKX')
  return {
    commission: assumed ? OKX_PERPETUAL_TAKER : commission,
    slippage: request?.strategy.slippage_ticks ?? 0,
    assumed,
  }
}

export const sameCosts = (a: CostLevel, b: CostLevel) => a.commission === b.commission && a.slippage === b.slippage

/** 带着松手时的成本让服务重跑一遍，跑完替换 base。上一次还没回来就断开。 */
export async function rerunCosts(run: StrategyRun): Promise<void> {
  const { request } = run
  if (!request) return
  const costs = costEntry(run).settled ?? startCosts(run)
  running.get(run.key)?.abort()
  const abort = new AbortController()
  running.set(run.key, abort)
  updateCost(run, { state: 'running' })
  const { benchmark: _benchmark, ...rest } = withCosts(request, costs)
  const reply = await research.backtest({ ...rest, netRebalance: true }, abort.signal)
  if (abort.signal.aborted) return
  running.delete(run.key)
  updateCost(
    run,
    reply.ok
      ? { state: 'idle', base: { run, request, costs, result: reply.value } }
      : { state: { error: reply.message || reply.reason } },
  )
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCostEntry(run: StrategyRun): CostEntry {
  const read = () => costEntry(run)
  return useSyncExternalStore(subscribe, read, read)
}
