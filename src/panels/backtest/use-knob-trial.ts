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
): { result: BacktestResult | null; failed: boolean } {
  const [trial, setTrial] = useState<{ key: string; run: StrategyRun; result: BacktestResult | null } | null>(null)
  const key = turns ? JSON.stringify(turns.map(([knob, value]) => [knob.id, value])) : ''
  const wanted = useRef({ key, turns, run })
  const busy = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  useEffect(() => {
    wanted.current = { key, turns, run }
    if (!turns || busy.current) return
    // 拖得比算得快：中间路过的不算，只算手停着的那一组。半路改了成本也算换了一组。
    const work = async () => {
      busy.current = true
      while (alive.current) {
        const now = wanted.current
        const { pineScript: script, pineMarket: market } = now.run
        if (!now.turns || !script || !market) break
        const strategy = await rerunPine(
          { ...script, ...turnKnobs(script.source, script.inputs, now.turns) },
          market.bars,
        ).catch(() => null)
        if (!alive.current) break
        setTrial({ key: now.key, run: now.run, result: strategy && toBacktest(strategy).result })
        if (wanted.current.key === now.key && wanted.current.run === now.run) break
      }
      busy.current = false
    }
    void work()
  }, [key, turns, run])
  // 换了成本或行情，旧的那份不算数；只是换了一组数，先留着上一组等新的。
  const mine =
    turns && trial?.run.pineScript === run.pineScript && trial?.run.pineMarket === run.pineMarket ? trial : null
  const result = mine?.result ?? null
  useEffect(() => {
    if (!onChart || !result) return
    changeTesterView(run.chartId, { trial: { key: run.key, result } })
    return () => changeTesterView(run.chartId, { trial: undefined })
  }, [onChart, result, run.chartId, run.key])
  return { result, failed: mine?.key === key && mine.result === null }
}
