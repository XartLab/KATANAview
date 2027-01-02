// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { axisOf, type Axis } from '../../analysis/pine/knob-axis'
import { findKnobs, turnKnobs, type Knob } from '../../analysis/pine/knobs'
import { packBars } from '../../analysis/pine/study'
import { sweepPine } from '../../analysis/pine/sweep'
import { scheduleAnimationFrame } from '../../time/ui-clock'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { barsId, holds, sweepOrder, type Cells } from './terrain-model'

export type Sweep = {
  id: string
  axes: readonly [Axis, Axis | null]
  cols: number
  rows: number
  cells: Cells
  done: number
  /** 铺完用了多少毫秒；没铺完是 null。 */
  elapsed: number | null
}

/** 用过的几片留着：换页回来、点了「用这组」之后接着看，不重铺。 */
const kept = new Map<string, Sweep>()
const KEEP = 4

function keep(sweep: Sweep) {
  kept.delete(sweep.id)
  kept.set(sweep.id, sweep)
  for (const id of kept.keys()) if (kept.size > KEEP) kept.delete(id)
}

/** 去掉那两个数之后是同一份策略、同一段行情，就是同一片地形。 */
function landId(run: StrategyRun, knobs: readonly Knob[]): string {
  const { source, inputs, tick, intervalMs } = run.pineScript!
  const level = turnKnobs(
    source,
    inputs,
    knobs.map((knob) => [knob, 1] as const),
  )
  return JSON.stringify([run.symbol, tick, intervalMs, barsId(run.pineMarket!.bars), knobs.map(({ id }) => id), level])
}

/** 留着的那片里没有现在这组数（手改过参数），就不能拿来用，得重铺。 */
function keptFor(id: string, knobs: readonly Knob[]): Sweep | undefined {
  const sweep = kept.get(id)
  return sweep && holds(sweep.axes, knobs) ? sweep : undefined
}

/** 脚本里能拧的数；不是 Pine、或要别的品种的行情，铺不了，是空的。 */
export function useKnobs(run: StrategyRun): Knob[] {
  const script = run.pineScript
  return useMemo(
    () =>
      script && run.pineMarket && !/\brequest\s*\./.test(script.source)
        ? findKnobs(script.source, script.schema, script.inputs)
        : [],
    [script, run.pineMarket],
  )
}

/** 拿选中的一两个参数把策略跑几百遍，算出一格交一格。 */
export function useSweep(run: StrategyRun, knobs: readonly Knob[]): Sweep | null {
  const [, redraw] = useState(0)
  const script = run.pineScript
  const bars = run.pineMarket?.bars
  const id = useMemo(() => (script && bars && knobs[0] ? landId(run, knobs) : null), [run, script, bars, knobs])
  useEffect(() => {
    if (!id || !script || !bars || !knobs[0]) return
    const old = keptFor(id, knobs)
    if (old && old.elapsed !== null) return
    const axes: Sweep['axes'] = old?.axes ?? [axisOf(knobs[0]), knobs[1] ? axisOf(knobs[1]) : null]
    const cols = axes[0].values.length
    const rows = axes[1]?.values.length ?? 1
    const jobs = Array.from({ length: cols * rows }, (_, index) => {
      const turns: [Knob, number][] = [[axes[0].knob, axes[0].values[index % cols]!]]
      if (axes[1]) turns.push([axes[1].knob, axes[1].values[Math.floor(index / cols)]!])
      return turnKnobs(script.source, script.inputs, turns)
    })
    const near = (axis: Axis | null, knob: Knob | undefined) =>
      Math.max(0, axis && knob ? axis.values.indexOf(knob.value) : 0)
    const cells: Cells = old ? [...old.cells] : Array.from({ length: jobs.length })
    const started = performance.now()
    let done = 0
    let cancel: (() => void) | null = null
    const show = (elapsed: number | null) => {
      cancel?.()
      cancel = null
      keep({ id, axes, cols, rows, cells: [...cells], done, elapsed })
      redraw((count) => count + 1)
    }
    const stop = sweepPine(
      { bars: packBars(bars), intervalMs: script.intervalMs, tick: script.tick },
      jobs,
      sweepOrder(cols, rows, [near(axes[0], knobs[0]), near(axes[1], knobs[1])]),
      (index, cell) => {
        cells[index] = cell
        done++
        cancel ??= scheduleAnimationFrame(() => show(null))
      },
      () => show(performance.now() - started),
    )
    return () => {
      stop()
      cancel?.()
    }
  }, [id, script, bars, knobs])
  return id ? (keptFor(id, knobs) ?? null) : null
}
