// SPDX-License-Identifier: AGPL-3.0-only
import { catalogKeywords, type CatalogEntry, type CatalogItem, type MarketScope, type PanelKind } from './catalog'
import type { PanelInstance } from './kit/types'

// 面板目录怎么摆（#2280）：目录数据（catalog.ts）不动，这里只把它排成「一组一段」给 CatalogItems 画。
// 参照 OKX 网页版的「添加组件」（按用途分页、已放进来的打勾，2026-11-23 实操）与 Blender 编辑器类型下拉（按类别分组）。

/** 目录里的一段：组名（顶层不在任何组里的项是没有名字的一段），和它的项。 */
export type CatalogSection = { name: string | null; items: CatalogItem[] }

/** 一项在「已开」里的键：内置分析工具入口是「analysis:工具」，其余是面板种类。 */
export const catalogKey = (item: CatalogItem): string => (item.tool ? `${item.kind}:${item.tool}` : item.kind)

/** 一个开着的面板对应目录里的哪一项：放着内置工具（没有看板、没有自带定义）的分析组件算那个工具的入口。 */
export function widgetCatalogKey(widget: PanelInstance): string {
  const { settings } = widget.config
  const tool = widget.kind === 'analysis' && !settings.board && !settings.definition ? settings.tool : undefined
  return typeof tool === 'string' && tool !== '' ? `${widget.kind}:${tool}` : widget.kind
}

/** 面板开在哪：格子与它在格子里的第几个页签。 */
export type OpenPanel = { paneId: string; index: number }

/** 工作区里已开的面板，按目录键取第一处（格子的顺序）。 */
export function openPanels(
  panes: readonly { id: string; widgets: readonly PanelInstance[] }[],
): ReadonlyMap<string, OpenPanel> {
  const open = new Map<string, OpenPanel>()
  for (const pane of panes)
    pane.widgets.forEach((widget, index) => {
      const key = widgetCatalogKey(widget)
      if (!open.has(key)) open.set(key, { paneId: pane.id, index })
    })
  return open
}

/** 搜索的别名：面板种类与工具编号（英文，界面是中文时敲英文也搜得到），扩展项再加包名，还有这一项自己登记的说法。 */
const aliases = (item: CatalogItem): string[] =>
  [item.kind, item.tool, item.pack?.id, ...catalogKeywords(item)].filter(
    (alias): alias is string => alias !== undefined,
  )

/**
 * 目录排成段：
 * - 顶层不在组里的项并成一段（没有组名），放在第一项出现的位置；分隔线不要，组就是分隔。
 * - 工作区不是跨市场时，整组都只在这个市场出现的组排到最前（A 股工作区的「A 股」组）。
 * - query 不空：组名、项的名字或别名含关键字（不分大小写）就留；组名命中留整组。结果仍按组列。
 * - 未实装（isBuilt 不认）的项不进段，单独返回，由调用方决定要不要展开。
 */
export function catalogSections(
  entries: readonly CatalogEntry[],
  options: { market: MarketScope; query: string; isBuilt: (kind: PanelKind) => boolean },
): { sections: CatalogSection[]; unbuilt: CatalogItem[] } {
  const needle = options.query.trim().toLowerCase()
  const hit = (text: string) => text.toLowerCase().includes(needle)
  const matches = (item: CatalogItem) => !needle || hit(item.name) || aliases(item).some(hit)
  const loose: CatalogSection = { name: null, items: [] }
  const sections: CatalogSection[] = []
  const unbuilt: CatalogItem[] = []
  const take = (section: CatalogSection, items: readonly CatalogItem[]) => {
    for (const item of items) (options.isBuilt(item.kind) ? section.items : unbuilt).push(item)
  }
  for (const entry of entries) {
    if (entry.type === 'separator') continue
    if (entry.type === 'item') {
      if (!sections.includes(loose)) sections.push(loose)
      if (matches(entry.item)) take(loose, [entry.item])
      continue
    }
    const all = flatItems(entry.entries)
    const section: CatalogSection = { name: entry.name, items: [] }
    take(section, needle && hit(entry.name) ? all : all.filter(matches))
    sections.push(section)
  }
  const local = (section: CatalogSection) =>
    options.market !== 'all' &&
    section.name !== null &&
    section.items.every((item) => item.markets?.includes(options.market))
  const kept = sections.filter((section) => section.items.length > 0)
  return { sections: [...kept.filter(local), ...kept.filter((section) => !local(section))], unbuilt }
}

const flatItems = (entries: readonly CatalogEntry[]): CatalogItem[] =>
  entries.flatMap((entry) =>
    entry.type === 'item' ? [entry.item] : entry.type === 'group' ? flatItems(entry.entries) : [],
  )
