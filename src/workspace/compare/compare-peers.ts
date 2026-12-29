// SPDX-License-Identifier: AGPL-3.0-only
import { isCompareMember } from '../../panels/kit/compare-link'
import type { PanelInstance } from '../../panels/kit/types'
import { findWidget, type ConsoleWorkspace, type WorkspaceState } from '../model'

// 多股对比（#3005）的成员怎么算：同一工作区（一页）里、设置里 compareLink 为 true 的同类面板。跟联动组并列：
// 联动组是「同一个品种」的几张图（品种、周期、交易日、十字线、范围都可联），多股对比是「不同品种、同一段时间」的几张图，
// 只联时间的那几样：十字线的时刻、可见时间范围（两样仍归工作区的「同步」开关管）与交易日（点日 K 一根，所有分时换到那天）。
// 品种与周期不跨品种联：周期由多股对比条一处切全页的日 K（不动分时），见 shell/workspace/CompareBar.tsx。纯函数。

/** 这一页的多股对比成员（阅读顺序：格子的先后、格内页签的先后）。 */
export function compareMembers(workspace: Pick<ConsoleWorkspace, 'layout'>): PanelInstance[] {
  return workspace.layout.panes.flatMap((pane) => pane.widgets).filter(isCompareMember)
}

/** widgetId 是多股对比成员时，同页、同类的别的成员；不是成员是空的（不是成员发的不跨品种）。 */
export function comparePeers(state: WorkspaceState, widgetId: string): PanelInstance[] {
  const found = findWidget(state, widgetId)
  if (!found || !isCompareMember(found.widget)) return []
  return compareMembers(found.workspace).filter((item) => item.id !== widgetId && item.kind === found.widget.kind)
}

/** 两份面板列表并起来，按 id 去重（联动组的同伴与多股对比的同伴会重：一只股票那一对图既同组又同是成员）。 */
export function unionPeers(first: readonly PanelInstance[], second: readonly PanelInstance[]): PanelInstance[] {
  const seen = new Set(first.map((item) => item.id))
  return [...first, ...second.filter((item) => !seen.has(item.id))]
}
