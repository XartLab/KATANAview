// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { LinkGroup } from '../../ui/Led'
import type { PanelInstance } from './types'

// 联动组的品种只显示一次（#2357，父规格 #2351 M-E）：同一联动组里，品种框只在「主面板」画，其余格子的标题栏只留联动色点与组名，
// 悬停色点看当前品种。主面板 = 组里第一个图表；组里没有图表，就是组里最先放进来的那个。
// 候选只算「看得见、又画得出品种框」的面板（藏在别的页签里、被最大化挡住的、没有品种工具的不算）：不然主面板被挡住时整组一个品种框也没有。
// 换品种本身不受影响：键盘打字（keyboard-wizard.ts）、自选里点一行、图表上的品种框都照旧。

/** 联动组 → 它的主面板的 id。 */
export type LinkMain = ReadonlyMap<LinkGroup, string>

/** 候选（顺序 = 放进来的先后）里每个联动组的主面板；没进组的面板不参与。 */
export function linkMainWidgets(
  widgets: readonly PanelInstance[],
  showsSymbol: (widget: PanelInstance) => boolean,
): LinkMain {
  const main = new Map<LinkGroup, string>()
  const groups = new Set<LinkGroup>()
  for (const widget of widgets) if (widget.group !== null && showsSymbol(widget)) groups.add(widget.group)
  for (const group of groups) {
    const members = widgets.filter((widget) => widget.group === group && showsSymbol(widget))
    main.set(group, (members.find((widget) => widget.kind === 'chart') ?? members[0]).id)
  }
  return main
}

/** 工作区在画布上提供；没有（组件测试台、弹出的预览）就是 null，每个面板都画品种框。 */
export const LinkMainContext = createContext<LinkMain | null>(null)

/** 这个面板的标题栏要不要画品种框：没进联动组的、组里的主面板画；组里别的面板不画。 */
export function useShowsSymbolBlock(instance: Pick<PanelInstance, 'id' | 'group'>): boolean {
  const main = useContext(LinkMainContext)
  if (main === null || instance.group === null) return true
  const id = main.get(instance.group)
  return id === undefined || id === instance.id
}

/** 工具条把品种工具让给了组里的主面板（这一格有品种工具、但没画）：联动换品种的闪烁改落在组标记上（#1647、#2357）。 */
export const SymbolYieldedContext = createContext(false)

export type LinkMember = { widget: PanelInstance; label: string }
export const LinkMembersContext = createContext<readonly LinkMember[]>([])
