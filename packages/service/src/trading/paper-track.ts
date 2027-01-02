// SPDX-License-Identifier: AGPL-3.0-only
import type { Dec } from '@katanaview/ledger'
import type { PaperInstance } from '@katanaview/market/wire/trading'
import type { Run } from './paper-strategy-orders.ts'

// 一条模拟户策略上线以后的累计盈亏。跑一分钟和跑一年都只留两百来个点：存满就隔一个抽掉一个，间隔加倍。

const FULL = 240
const FIRST_STEP_MS = 60_000

export type Track = { step: number; points: { time: number; total: number }[] }

export const startTrack = (time: number): Track => ({ step: FIRST_STEP_MS, points: [{ time, total: 0 }] })

/** 记下现在的累计盈亏。返回有没有多出一个点（多了才值得存盘）。 */
export function follow(track: Track, time: number, total: number): boolean {
  const { points } = track
  const before = points.at(-2)
  const last = points.at(-1)
  // 最后一个点一直跟着行情动，离上一个够远了才定下来。起点不动。
  if (before && last && time - before.time < track.step) {
    last.time = time
    last.total = total
    return false
  }
  points.push({ time, total })
  if (points.length > FULL) {
    track.step *= 2
    const end = points.length - 1
    track.points = points.filter((_, index) => index % 2 === 0 || index === end)
  }
  return true
}

/** 一条策略给界面看的样子。 */
export function instanceOf(run: Run, down: boolean, today: Dec | null): PaperInstance {
  const { account, instrument, name, interval, dailyLoss, expect } = run.input
  return {
    id: run.id,
    state: down ? 'retrying' : run.state,
    lastAction: run.lastAction,
    missed: run.missed,
    account,
    instrument,
    name,
    interval,
    dailyLoss,
    expect,
    started: run.started,
    track: run.track?.points,
    today: today?.toFixed() ?? null,
  }
}
