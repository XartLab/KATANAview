// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { turnKnobs, type Knob } from '../../analysis/pine/knobs'
import { toBacktest } from '../../analysis/pine/strategy'
import { rerunPine } from '../../analysis/pine/study'
import type { BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { changeTesterView } from '../kit/order/tester-view'

/** 点拖到哪一组，就把那一组完整跑一遍，交出每一笔；图上的买卖点也换成它的。null 是图上现在那组。 */
export function useKnobTrial(
  run: StrategyRun,
  turns: readonly (readonly [Knob, number])[] | null,
  onChart: boolean,
): BacktestResult | null {
  const [trial, setTrial] = useState<{ key: string; result: BacktestResult } | null>(null)
  const key = turns ? JSON.stringify(turns.map(([knob, value]) => [knob.id, value])) : ''
  const wanted = useRef({ key, turns })
  const busy = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  useEffect(() => {
    wanted.current = { key, turns }
    const { pineScript: script, pineMarket: market } = run
    if (!turns || !script || !market || busy.current) return
    // 拖得比算得快：中间路过的不算，只算手停着的那一组。
    const work = async () => {
      busy.current = true
      while (alive.current && wanted.current.turns) {
        const { key, turns } = wanted.current
        const strategy = await rerunPine({ ...script, ...turnKnobs(script.source, script.inputs, turns) }, market.bars)
        if (alive.current && strategy) setTrial({ key, result: toBacktest(strategy).result })
        if (wanted.current.key === key) break
      }
      busy.current = false
    }
    void work()
  }, [key, turns, run])
  const result = turns ? (trial?.result ?? null) : null
  useEffect(() => {
    if (!onChart || !result) return
    changeTesterView(run.chartId, { trial: { key: run.key, result } })
    return () => changeTesterView(run.chartId, { trial: undefined })
  }, [onChart, result, run.chartId, run.key])
  return result
}
