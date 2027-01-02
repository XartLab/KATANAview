// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { axisOf } from '../../../analysis/pine/knob-axis'
import { turnKnobs, type Knob } from '../../../analysis/pine/knobs'
import { toBacktest } from '../../../analysis/pine/strategy'
import { rerunPine } from '../../../analysis/pine/study'
import type { BacktestResult } from '../../../connections/sources/research'
import { sweepCell } from '../../../analysis/pine/sweep-cell'
import type { StrategyRun } from './strategy-runs'
import { changeTesterView } from './tester-view'
import { setTuning } from './tuning'

// 代码里的一个数换成别的，策略就走成另一条路。点中一个数，把它从小到大的每一条路都算出来，
// 图上画、代码里改，都认这一份。

export type Path = { value: number; equity: readonly (number | null)[]; net: number; result: BacktestResult }
export type Spot = { start: number; end: number }
export type Paths = {
  run: StrategyRun
  /** 编辑器里的原文：跑的那份可能换过手续费，字的位置对不上。 */
  code: string
  knob: Knob
  spot: Spot
  values: readonly number[]
  /** 现在代码里写着的是第几个。 */
  base: number
  /** 跟 values 一一对应；没算到的是 undefined，跑不出来的是 null。 */
  paths: readonly (Path | null | undefined)[]
  /** 正指着第几个。 */
  at: number | null
}

let now: Paths | null = null
/** 刚挑完一条、光标还没挪开的图：双击的第二下不能算成点图下单。 */
let landed: string | null = null
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
function put(next: Paths | null) {
  now = next
  for (const fn of listeners) fn()
}

export const usePaths = (chartId: string): Paths | null =>
  useSyncExternalStore(subscribe, () => (now?.run.chartId === chartId ? now : null))

/** 正在挑走法，或刚挑完光标还没挪开；指来指去不用跟着重画。 */
export const usePicking = (chartId: string): boolean =>
  useSyncExternalStore(subscribe, () => now?.run.chartId === chartId || landed === chartId)

/** 先算近的再算远的，扇面从现在这条往两边散开。 */
export async function openPaths(run: StrategyRun, code: string, knob: Knob, spot: Spot): Promise<void> {
  const { pineScript: script, pineMarket: market } = run
  if (!script || !market) return
  closePaths()
  const { values } = axisOf(knob)
  const base = values.indexOf(knob.value)
  const mine = (open: Paths | null): open is Paths => open?.run === run && open.spot === spot
  put({ run, code, knob, spot, values, base, paths: values.map(() => undefined), at: null })
  setTuning({ script: code, spots: [{ ...spot, trying: null }] })
  const order = values.map((_, i) => i).sort((a, b) => Math.abs(a - base) - Math.abs(b - base))
  for (const index of order) {
    const value = values[index]!
    const turned = turnKnobs(script.source, script.inputs, [[knob, value]])
    const strategy = await rerunPine({ ...script, ...turned }, market.bars).catch(() => null)
    if (!mine(now)) return
    const cell = sweepCell(strategy)
    // 一笔都没做的不算一条路。
    const path =
      strategy && cell && cell.trades > 0
        ? {
            value,
            equity: strategy.equity,
            net: cell.net,
            result: toBacktest(strategy).result,
          }
        : null
    put({ ...now, paths: now.paths.map((old, i) => (i === index ? path : old)) })
  }
}

/** 指着一条路：代码里的数和图上的买卖点都换成它的；null 是谁也没指。 */
export function pointPath(at: number | null): void {
  if (!now || now.at === at) return
  const { run, code, spot, values, base, paths } = now
  put({ ...now, at })
  // 指着现在这条，等于什么都没换。
  const other = at === null || at === base ? null : at
  const path = other === null ? null : paths[other]
  setTuning({ script: code, spots: [{ ...spot, trying: other === null ? null : values[other]! }] })
  changeTesterView(run.chartId, { trial: path ? { key: run.key, result: path.result } : undefined })
}

export function closePaths(): void {
  if (!now) return
  changeTesterView(now.run.chartId, { trial: undefined })
  setTuning(null)
  put(null)
}

/** 源码里这个数换成另一个；原来写着小数点的，换成整数也留着小数点。 */
/** 挑定了：收起来，等光标挪开再把图上的点击还回去。 */
export function landPath(at: { clientX: number; clientY: number }): void {
  if (!now) return
  landed = now.run.chartId
  closePaths()
  const moved = (event: PointerEvent) => {
    if (Math.hypot(event.clientX - at.clientX, event.clientY - at.clientY) < 4) return
    window.removeEventListener('pointermove', moved, true)
    landed = null
    put(now)
  }
  window.addEventListener('pointermove', moved, true)
}

export function rewriteNumber(source: string, { start, end }: Spot, value: number): string {
  const text = source.slice(start, end).includes('.') && Number.isInteger(value) ? value.toFixed(1) : String(value)
  return source.slice(0, start) + text + source.slice(end)
}
