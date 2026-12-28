// SPDX-License-Identifier: AGPL-3.0-only
import { mcCurve, mcMerge, mcSlice, mcSlices, MC_SEED, type McStatistic } from '@katanaview/market/backtest-monte-carlo'
import { useEffect, useState } from 'react'

// 每片后检查预算，超出就把剩余模拟交给下一个任务。界面上限为每次 10 万笔，此时每片只算一次。
const BUDGET_MS = 8

type Input = { pool: readonly number[]; simulations: number; trades: number; statistic: McStatistic }
type Done = { input: Input; sorted: Float64Array; curve: { percent: number; value: number }[]; ms: number }

/**
 * 蒙特卡洛的累计分布曲线。pending 为真时 curve、sorted 和 shown（它们是用哪组参数算的）都还是上一次的，三者永远成套：
 * 界面标题、读数、说明都从 shown 取，不会出现新标题配旧曲线。
 */
export function useMonteCarlo(pool: readonly number[], simulations: number, trades: number, statistic: McStatistic) {
  const [done, setDone] = useState<Done | null>(null)
  useEffect(() => {
    let cancelled = false
    const options = { simulations, trades, seed: MC_SEED, statistic }
    const total = pool.length === 0 ? 0 : mcSlices(simulations, trades)
    const parts: Float64Array[] = []
    const started = performance.now()
    let timer: ReturnType<typeof setTimeout>
    const step = () => {
      if (cancelled) return
      const frame = performance.now()
      while (parts.length < total && performance.now() - frame < BUDGET_MS)
        parts.push(mcSlice(pool, options, parts.length))
      if (parts.length < total) {
        timer = setTimeout(step, 0)
        return
      }
      const sorted = mcMerge(parts)
      setDone({
        input: { pool, simulations, trades, statistic },
        sorted,
        curve: mcCurve(sorted),
        ms: performance.now() - started,
      })
    }
    timer = setTimeout(step, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [pool, simulations, trades, statistic])
  const input = done?.input
  const current =
    input?.pool === pool &&
    input.simulations === simulations &&
    input.trades === trades &&
    input.statistic === statistic
  return {
    curve: done?.curve ?? [],
    sorted: done?.sorted ?? new Float64Array(),
    shown: input ?? null,
    ms: done?.ms ?? 0,
    pending: !current,
  }
}
