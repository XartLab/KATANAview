import type { HotkeyId } from '../hotkeys/hotkey-table'
import { availableIn, CATALOG, PANEL_GROUPS, type CatalogItem, type MarketScope, type PanelGroup } from './catalog'

// 「面板」菜单的内容：目录按用途分组、去掉未实装的、按条数配成两列。纯函数，菜单组件与快捷键都读这里。

export type PanelMenuGroup = { name: PanelGroup; items: CatalogItem[] }

/**
 * 这个市场的工作区里菜单该列的面板：已实装的（built 由注册表给）、对这个市场适用的，按 PANEL_GROUPS 的顺序分组，空组不出现。
 * 未实装的不列：目录里还留着它们（存档、Agent 的 catalog 认得），做出来就自动出现。
 */
export function panelMenuGroups(market: MarketScope, built: (kind: string) => boolean): PanelMenuGroup[] {
  return PANEL_GROUPS.flatMap((name) => {
    const items = CATALOG.filter((item) => item.group === name && availableIn(item, market) && built(item.kind))
    return items.length ? [{ name, items }] : []
  })
}

/** 一组占的高度：组名一行（按 1.4 个条目算，带上组间距）加每项一行。 */
const weight = (group: PanelMenuGroup) => group.items.length + 1.4

/**
 * 分成两列：保持组的先后顺序，从第 k 组切开，让两列里较高的那列最矮（同高取靠前的切法）。只有一组或没有时是一列。
 * 照 OpenMarket 的两列版面，只是它的分列是手排的。
 */
export function panelMenuColumns(groups: readonly PanelMenuGroup[]): PanelMenuGroup[][] {
  if (groups.length < 2) return groups.length ? [[...groups]] : []
  let best = 1
  let bestHeight = Infinity
  for (let cut = 1; cut < groups.length; cut++) {
    const left = groups.slice(0, cut).reduce((sum, group) => sum + weight(group), 0)
    const right = groups.slice(cut).reduce((sum, group) => sum + weight(group), 0)
    if (Math.max(left, right) < bestHeight) {
      best = cut
      bestHeight = Math.max(left, right)
    }
  }
  return [groups.slice(0, best), groups.slice(best)]
}

/** 有快捷键的面板：目录项 kind → 快捷键表里的动作。面板菜单标的键、App 里按键打开面板都读它。 */
export const PANEL_HOTKEYS = {
  chart: 'panel.open.chart',
  dom: 'panel.open.dom',
  smartTape: 'panel.open.smartTape',
  bidAskTape: 'panel.open.bidAskTape',
  watchlist: 'panel.open.watchlist',
  journal: 'panel.open.journal',
  alerts: 'panel.open.alerts',
} as const satisfies Record<string, HotkeyId>

export const panelHotkeyId = (kind: string): HotkeyId | undefined =>
  (PANEL_HOTKEYS as Partial<Record<string, HotkeyId>>)[kind]

/** 快捷键动作对应的面板；不是打开面板的动作是 undefined。 */
export const panelOfHotkey = (id: string): string | undefined =>
  Object.entries(PANEL_HOTKEYS).find(([, hotkey]) => hotkey === id)?.[0]
