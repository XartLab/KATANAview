// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { TOPIC_ORDER, type TabMark } from '../../panels/kit/attention'
import type { AttentionSignal, AttentionTopic } from '../../panels/kit/types'
import { specFor } from '../../panels/registry'
import type { WorkspaceState } from '../model'

// 页签上的记号（#2291）：哪个面板记着哪几类事。纯函数，状态在控制器里（store 的 attention，不存档）。
// 只记看不见的页签：格子里不是当前页的那几个面板（它们不挂载，自己发不出声音）。一个面板成了它那一格的当前页
// （点、键盘、拖动、关掉旁边的、Agent 换页，不管哪条路），记号就清掉（tmux 选中窗口以后清掉活动标记，待核对：这次只读到
// monitor-activity 那一句）。

export type TabMarks = Readonly<Record<string, TabMark>>
export const NO_TAB_MARKS: TabMarks = {}

/** 面板在、但不是它那一格的当前页（在不在当前工作区不管：换过去时它也还是被挡着）。 */
export function hiddenTab(state: WorkspaceState, widgetId: string): boolean {
  for (const workspace of state.workspaces)
    for (const pane of workspace.layout.panes) {
      const index = pane.widgets.findIndex((widget) => widget.id === widgetId)
      if (index >= 0) return index !== pane.activeWidgetIndex
    }
  return false
}

/** 记一笔（on）或撤掉这一类（off）。看得见的面板不记；什么都没变返回原来那份。 */
export function markTab(
  marks: TabMarks,
  state: WorkspaceState,
  widgetId: string,
  topic: AttentionTopic,
  on: boolean,
): TabMarks {
  const mark = marks[widgetId]
  if (!on) {
    if (!mark?.[topic]) return marks
    const { [topic]: _gone, ...rest } = mark
    if (Object.keys(rest).length > 0) return { ...marks, [widgetId]: rest }
    const { [widgetId]: _mark, ...others } = marks
    return others
  }
  if (!hiddenTab(state, widgetId)) return marks
  // 断线是状态，只记有没有；告警、成交是一件件的事，记几次。
  const count = topic === 'feed' ? 1 : (mark?.[topic] ?? 0) + 1
  if (mark?.[topic] === count) return marks
  return { ...marks, [widgetId]: { ...mark, [topic]: count } }
}

/** 去掉已经看得见或已经没了的面板的记号；都还在返回原来那份。 */
export function pruneMarks(marks: TabMarks, state: WorkspaceState): TabMarks {
  const ids = Object.keys(marks)
  const kept = ids.filter((id) => hiddenTab(state, id))
  if (kept.length === ids.length) return marks
  return Object.fromEntries(kept.map((id) => [id, marks[id]]))
}

/** 一件事算哪些面板的（按各面板 spec.attention 的声明），看不看得见不管（markTab 管）。 */
export function signalTargets(state: WorkspaceState, signal: AttentionSignal): string[] {
  return state.workspaces.flatMap((workspace) =>
    workspace.layout.panes.flatMap((pane) =>
      pane.widgets.filter((widget) => specFor(widget.kind).attention?.(signal, widget) === true).map((item) => item.id),
    ),
  )
}

/** 记号的一句话（读屏名字与悬停提示用，灯不单靠颜色）：由重到轻，例「数据源断开、2 次告警」。 */
export function markText(mark: TabMark): string {
  return TOPIC_ORDER.filter((topic) => (mark[topic] ?? 0) > 0)
    .map((topic) => {
      const count = mark[topic] ?? 0
      if (topic === 'feed') return t`数据源断开`
      return topic === 'alert' ? t`${count} 次告警` : t`${count} 笔成交`
    })
    .join(t`、`)
}
