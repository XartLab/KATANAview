// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../panels/kit/types'
import type { WorkspaceState } from './model'

// Agent 刚动过哪些面板（#1762，动效第一层「Agent 的存在感」）：Agent 的写入成功以后，store.ts 把写入前后不一样的面板报到这里，
// 面板外壳（PaneFrame）订阅自己那几个面板的号，号一变就放一遍「Agent 的手」：四角括号亮起、一道扫描线扫过。
// 只记「第几次」不记时刻：界面拿它当 key 重放动画，用不着钟；也不进存档，刷新就没了（那时留下的是常驻的「Agent · 未核对」药丸）。
// 只有写入算：Agent 读面板不亮，免得轮询的 Agent 让整个工作区一直闪。

/**
 * 这一下是什么：touch 是 Agent 刚写过；accept / revert 是人对试穿做了决定（接受：存进工作区；还原：回到试穿前）。
 * 三种放的动效不一样（shell.css 的 .kc-pane-agent）：写是琥珀括号加扫描线，接受是括号换成信号橙扣紧、盖一个「已接受」，
 * 还原是琥珀括号往外松开、盖一个「已还原」。琥珀是 Agent 的颜色，信号橙是人的：接受就是这一格从 Agent 手里交到人手里。
 */
export type AgentMoment = 'touch' | 'accept' | 'revert'

const stamps = new Map<string, { count: number; moment: AgentMoment }>()
const listeners = new Set<() => void>()
let count = 0

/** 写入前后不一样的面板（新开的、对象换了的）。只看 workspaceId 这一个工作区。 */
export function changedWidgetIds(before: WorkspaceState, after: WorkspaceState, workspaceId: string): string[] {
  const previous = new Map<string, PanelInstance>()
  for (const workspace of before.workspaces)
    if (workspace.id === workspaceId)
      for (const pane of workspace.layout.panes) for (const widget of pane.widgets) previous.set(widget.id, widget)
  const changed: string[] = []
  for (const workspace of after.workspaces)
    if (workspace.id === workspaceId)
      for (const pane of workspace.layout.panes)
        for (const widget of pane.widgets) if (previous.get(widget.id) !== widget) changed.push(widget.id)
  return changed
}

const mark = (widgetIds: readonly string[], moment: AgentMoment) => {
  if (widgetIds.length === 0) return
  count += 1
  for (const id of widgetIds) stamps.set(id, { count, moment })
  for (const listener of listeners) listener()
}

export const agentActivity = {
  touch: (widgetIds: readonly string[]) => mark(widgetIds, 'touch'),
  /** 人接受或还原了试穿：试穿里 Agent 动过的那几格各放一遍。还原后已经不在的格子没有东西可放，不用管。 */
  settle: (widgetIds: readonly string[], accepted: boolean) => mark(widgetIds, accepted ? 'accept' : 'revert'),
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  /**
   * 这几个面板里最近的一下：「第几次:是什么」，没动过是空串。拼成字符串是为了给 useSyncExternalStore 一个比得出变没变的值，
   * 界面拿它当 key（变了就从头重放），用 parseMoment 拆回来。
   */
  latest(widgetIds: readonly string[]): string {
    let latest: { count: number; moment: AgentMoment } | undefined
    for (const id of widgetIds) {
      const stamp = stamps.get(id)
      if (stamp && (!latest || stamp.count > latest.count)) latest = stamp
    }
    return latest ? `${latest.count}:${latest.moment}` : ''
  },
}

export const parseMoment = (latest: string): AgentMoment | null =>
  latest === '' ? null : (latest.slice(latest.indexOf(':') + 1) as AgentMoment)
