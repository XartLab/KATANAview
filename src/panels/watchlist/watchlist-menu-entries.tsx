// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import type { MenuEntry, PanelContext } from '../kit/types'
import { watchlistName } from '../kit/watchlist-name'
import type { RowGroup } from '../kit/watchlist-model'
import { flagOf, watchlistSections, type FlagColor, type Watchlist } from '../kit/watchlists'
import type { PanelHost } from '../kit/host'
import type { WatchlistActions } from './use-watchlist-actions'
import type { OrderBlock } from './watchlist-order'

// 自选表的右键菜单（从 WatchlistTable 拆出来，行为不变）：行菜单、分组菜单、面板菜单。

export type MenuModel = {
  ctx: PanelContext
  list: Watchlist
  lists: readonly Watchlist[]
  groups: readonly RowGroup[]
  actions: WatchlistActions
  block: OrderBlock | null
  canOpen: boolean
  host: PanelHost
  open: (ref: string) => void
  onAdd: () => void
}

/** 这几个品种共有的旗标颜色；颜色不一样或没有是 null。 */
export const flaggedAs = (lists: readonly Watchlist[], refs: readonly string[]): FlagColor | null => {
  const flags = new Set(refs.map((ref) => flagOf(lists, ref)))
  return flags.size === 1 ? [...flags][0] : null
}

export function panelMenuEntries({ ctx, onAdd, actions }: MenuModel): MenuEntry[] {
  return [
    { type: 'item', label: t`添加品种…`, onSelect: onAdd },
    { type: 'item', label: t`添加分组`, onSelect: () => actions.addSection() },
    { type: 'item', label: t`管理列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]
}

export function sectionMenuEntries(model: MenuModel, sectionId: string): MenuEntry[] {
  const { list, groups, actions } = model
  const { act, setEditing } = actions
  const group = groups.find((item) => item.section?.id === sectionId)
  const section = watchlistSections(list).find((item) => item.id === sectionId)
  if (!section) return panelMenuEntries(model)
  const count = group?.total ?? 0
  const sectionName = watchlistName(section)
  return [
    {
      type: 'item',
      label: section.collapsed ? t`展开` : t`折叠`,
      onSelect: () =>
        act({ type: 'collapseSection', list: list.id, section: section.id, collapsed: !section.collapsed }),
    },
    { type: 'item', label: t`改名`, onSelect: () => setEditing(section.id) },
    { type: 'separator' },
    {
      type: 'item',
      label: t`删除分组（品种留下）`,
      onSelect: () => act({ type: 'removeSection', list: list.id, section: section.id }, t`已删分组「${sectionName}」`),
    },
    {
      type: 'item',
      label: count ? t`删除分组和其中 ${plural(count, { other: '# 个品种' })}` : t`删除分组和其中品种`,
      disabled: count === 0,
      onSelect: () =>
        act(
          { type: 'removeSection', list: list.id, section: section.id, withSymbols: true },
          t`已删分组「${sectionName}」和其中 ${plural(count, { other: '# 个品种' })}`,
        ),
    },
  ]
}
