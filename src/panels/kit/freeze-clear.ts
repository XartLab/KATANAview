// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { hotkeyKeys, matchHotkey } from '../../hotkeys/match'
import { createStore, useSelector } from '@tanstack/react-store'
import { useEffect, type KeyboardEvent } from 'react'
import type { PaintHandle } from './paint-client'
import type { MenuEntry } from './types'

// 成交带类面板（智能磁带、Bid/Ask Tape）的冻结与清空，照 ATAS 的 Freeze 与 Reset（8.0.15 起 Reset / Ctrl+R 清空成交，设置不动）。
// 冻结是这一刻的界面状态，不存进工作区：工具条与主体经 frozenPanels 共用；清空经 clearers 找到 Worker 里的那个画家，
// 画家收到 CLEAR_COMMAND 自己清。ATAS 的 Reset 我们叫「清空」，免得跟「恢复出厂设置」混。

/** 画家收到的清空命令。 */
export const CLEAR_COMMAND = 'clear'

/** 每个面板冻没冻结。 */
export const frozenPanels = createStore<Record<string, boolean>>({})
const clearers = new Map<string, () => void>()

/** 冻结只对开着的表有用：没有表（没选品种、没连接、还在加载）时按了也不记。 */
export const toggleFreeze = (id: string) => {
  if (clearers.has(id)) frozenPanels.setState((state) => ({ ...state, [id]: !state[id] }))
}
export const clearPanel = (id: string) => clearers.get(id)?.()

/** 右键菜单里的两项：冻结（打勾）、清空（Mod+R）。 */
export const freezeClearEntries = (id: string, frozen: boolean): MenuEntry[] => [
  { type: 'item', label: t`冻结`, checked: frozen, onSelect: () => toggleFreeze(id) },
  { type: 'item', label: t`清空`, keys: hotkeyKeys('tape.clear'), onSelect: () => clearPanel(id) },
]

/**
 * 主体用：读冻结状态；register 交给 PaintSurface 的 onHandle，清空才找得到画家；onKeyDown 挂在表与右键菜单上，
 * Mod+R 清空（键在快捷键表里；浏览器默认是刷新页面，面板或菜单有焦点时拦下）。卸下时把这个面板的记录删掉。
 */
export function useFreezeClear(id: string) {
  const frozen = useSelector(frozenPanels, (state) => state[id] ?? false)
  useEffect(
    () => () => {
      clearers.delete(id)
      frozenPanels.setState(({ [id]: _gone, ...rest }) => rest)
    },
    [id],
  )
  // 新挂上的画家从不冻结开始（它拿不到冻结那一刻的画面），界面跟着解冻，两边才对得上。
  const register = (handle: PaintHandle | null) => {
    if (handle) {
      clearers.set(id, () => handle.input({ type: 'command', name: CLEAR_COMMAND }))
      if (frozenPanels.state[id]) frozenPanels.setState((state) => ({ ...state, [id]: false }))
    } else clearers.delete(id)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (matchHotkey(event, ['tape']) === 'tape.clear') {
      event.preventDefault()
      clearPanel(id)
    }
  }
  return { frozen, register, onKeyDown }
}
