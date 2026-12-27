// SPDX-License-Identifier: AGPL-3.0-only
import { mcCurve, mcMerge, mcSlice, mcSlices, MC_SEED, type McStatistic } from '@katanaview/market/backtest-monte-carlo'
import { useEffect, useState } from 'react'

// 一片（MC_SLICE 次）之间让出主线程：一帧里最多算这么久再交还。实测 1000 次 × 1000 笔一口气约 12ms（packages/market 的 mcRun，
// 2026-12-27 本机量），一帧约 16ms，取 8ms 留给渲染。笔数少时一帧就算完。
const BUDGET_MS = 8

type Input = { pool: readonly number[]; simulations: number; trades: number; statistic: McStatistic }
type Done = { input: Input; curve: { percent: number; value: number }[]; ms: number }

/** 蒙特卡洛的累计分布曲线。pending 为真时曲线还是上一次的结果（换了参数，新的还在算）。 */
export function useMonteCarlo(pool: readonly number[], simulations: number, trades: number, statistic: McStatistic) {
  const [done, setDone] = useState<Done | null>(null)
  useEffect(() => {
    let cancelled = false
    const options = { simulations, trades, seed: MC_SEED, statistic }
    const total = pool.length === 0 ? 0 : mcSlices(simulations)
    const parts: Float64Array[] = []
    const started = performance.now()
    const step = () => {
      if (cancelled) return
      const frame = performance.now()
      while (parts.length < total && performance.now() - frame < BUDGET_MS)
        parts.push(mcSlice(pool, options, parts.length))
      if (parts.length < total) {
        setTimeout(step, 0)
        return
      }
      setDone({
        input: { pool, simulations, trades, statistic },
        curve: mcCurve(mcMerge(parts)),
        ms: performance.now() - started,
      })
    }
    const timer = setTimeout(step, 0)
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
  return { curve: done?.curve ?? [], ms: done?.ms ?? 0, pending: !current }
}
