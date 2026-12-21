// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { signalShapes } from './crosses'
import { line, out, upDown, VIOLET } from './study-kit'
import { emptyOutput, type Series, type StudyDef, type StudyNote } from './types'

// 分时价上穿 / 下穿均价（A 股盯盘，TSP 对齐表 G05）。口径照 tick-stock-panel（MIT，2fcd397）操作说明书 17.3 与
// backend/app/strategy/intraday_signals.py：只看走完的 K 线，收盘从均价一边换到另一边的那一根是信号，当天第一根只定在哪一边。
// 均价同分时图的均价线（vwap-twap 的默认参数：典型价、按 UTC 日清零）。价等于均价不换边：一字板全天价等于均价。
// 告警用的是 @katanaview/alerts 的 averageCrosses，两边一致由应用的 average-cross-parity.test.ts 逐例比。

const DAY = 86_400_000
/** 价等于均价的容差（相对值），同 @katanaview/alerts 的 average.ts。 */
const EPSILON = 1e-9

export type AverageCross = { index: number; up: boolean }

export function averageCross(bars: readonly Bar[]): { average: Series; starts: number[]; crosses: AverageCross[] } {
  const average: Series = []
  const starts: number[] = []
  const crosses: AverageCross[] = []
  let day = Number.NaN
  let turnover = 0
  let volume = 0
  let above: boolean | null = null
  bars.forEach((bar, index) => {
    const today = Math.floor(bar.time / DAY)
    if (today !== day) {
      if (index > 0) starts.push(index)
      day = today
      turnover = 0
      volume = 0
      above = null
    }
    turnover += ((bar.high + bar.low + bar.close) / 3) * bar.volume
    volume += bar.volume
    const mean = volume > 0 ? turnover / volume : null
    average.push(mean)
    if (mean === null || Math.abs(bar.close - mean) <= mean * EPSILON) return
    const now = bar.close > mean
    if (above !== null && above !== now) crosses.push({ index, up: now })
    above = now
  })
  return { average, starts, crosses }
}

const TEXTS = { up: 'Crossed above average', down: 'Crossed below average', intradayOnly: 'Intraday bars only' }

export const AVERAGE_CROSS: StudyDef = {
  id: 'average-cross',
  title: 'Price × Intraday Average',
  short: 'Avg cross',
  overlay: true,
  precision: null,
  clock: 'minute',
  notes: Object.entries(TEXTS),
  inputs: [{ key: 'line', label: 'Average line', type: 'bool', default: true, legend: false }],
  compute: (bars, inputs, env) => {
    const step = env.intervalMs ?? 0
    if (step >= DAY) {
      const note: StudyNote = { key: 'intradayOnly', text: TEXTS.intradayOnly }
      return { ...emptyOutput(), notes: bars.map(() => note) }
    }
    const { average, starts, crosses } = averageCross(bars)
    const { up, down } = upDown(env)
    const { now } = env
    // 正在走的那一根还会变，走完才标。
    const done = now === undefined ? crosses : crosses.filter(({ index }) => bars[index].time + step <= now)
    const notes: (StudyNote | null)[] = bars.map(() => null)
    for (const cross of done) {
      const key = cross.up ? 'up' : 'down'
      notes[cross.index] = { key, text: TEXTS[key] }
    }
    const shapes = signalShapes(done, ({ index, up: rising }) => {
      const key = rising ? 'up' : 'down'
      return {
        shape: rising ? 'arrow-up' : 'arrow-down',
        color: rising ? up : down,
        id: `${index}`,
        value: bars[index].close,
        tooltip: TEXTS[key],
        localized: { tooltip: [{ text: TEXTS[key], id: `study.average-cross.text.${key}` }] },
      }
    })
    return out(inputs.line ? [line('average', 'Average', average, VIOLET, { width: 2, breaks: starts })] : [], {
      marks: { shapes },
      notes,
    })
  },
}
