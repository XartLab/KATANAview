// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { ReplayPeer, ReplayScope } from '../../../connections/sources/replay'

// 回放模式（#251；放在 kit 里，别的面板的「开始回放」也要进它，#1452）：图表工具条的回放按钮按下后，这张图底部出控制条的那段时间。它是界面状态，不入存档、不发给 Worker
// （回放时钟本身在 connections/replay.ts，模式比它宽：还没选起点时有模式、没有回放）。同一时间只有一张图在回放模式里。

export type ReplayMode = {
  /** 发起回放的图表面板 id，控制条在它上面。 */
  owner: string
  scope: ReplayScope
  /** 回放周期：'auto' 是自动选择（单图用图表周期，全部图表用各图的最大公共周期），否则是毫秒。 */
  step: 'auto' | number
  /** 速度：每秒几步。 */
  speed: number
  /** 正在选起点（鼠标带蓝色竖线和剪刀，点一根 K 线）。 */
  pick: boolean
  /** 全部图表时其他参与图表的品种与周期（控制条一直更新它，退出存会话时用）。 */
  peers: ReplayPeer[]
}

/** 回放速度的默认值：每秒几步。 */
export const DEFAULT_SPEED = 1

let current: ReplayMode | null = null
const listeners = new Set<() => void>()

export const currentMode = (): ReplayMode | null => current

export function setMode(next: ReplayMode | null): void {
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
}

/** 这张图（owner）进回放模式、先选起点：图表工具条的回放钮和别的面板的「开始回放」入口都走这里。 */
export function enterReplayMode(owner: string): void {
  setMode({ owner, scope: 'single', step: 'auto', speed: DEFAULT_SPEED, pick: true, peers: [] })
}

/** 改模式里的几项；没有模式时什么也不做。 */
export function patchMode(patch: Partial<ReplayMode>): void {
  if (current) setMode({ ...current, ...patch })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useReplayMode = (): ReplayMode | null => useSyncExternalStore(subscribe, currentMode)
