// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { Flag } from 'lucide-react'
import { hotkeyKeys } from '../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../kit/types'
import { flagName, watchlistName } from '../kit/watchlist-name'
import type { RowGroup } from '../kit/watchlist-model'
import {
  FLAG_COLORS,
  flagOf,
  watchlistGroups,
  watchlistSections,
  type FlagColor,
  type Watchlist,
} from '../kit/watchlists'
import type { WatchlistActions } from './use-watchlist-actions'
import { stepPlace, type OrderBlock } from './watchlist-order'

// 自选表的右键菜单（从 WatchlistTable 拆出来，行为不变）：行菜单、分组菜单、面板菜单。

export type MenuModel = {
  ctx: PanelContext
  list: Watchlist
  lists: readonly Watchlist[]
  groups: readonly RowGroup[]
  actions: WatchlistActions
  block: OrderBlock | null
  canOpen: boolean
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

// 行的右键菜单，次序照 TradingView 自选（tradingview.com/chart，2026-11-11 实操右键一行）：最上面 Flag/Unflag 一行加七个色点，
// 然后 加到列表 ›、笔记，分隔线，添加分组、添加品种。它没有的（移到列表 / 分组、上下移、提醒、移除、在图上打开）排在后面。
// 「加到对比」没做：要给图表面板发动作，另算。
export function rowMenuEntries(model: MenuModel, refs: readonly string[]): MenuEntry[] {
  const { ctx, list, lists, groups, actions, block, canOpen, open, onAdd } = model
  const { expand, flag, moveTo, nudge, placeInto, remove, addSection } = actions
  const others = lists.filter((item) => item.id !== list.id)
  const sections = watchlistSections(list)
  const codeOf = (ref: string) => groups.flatMap((group) => group.rows).find((row) => row.ref === ref)?.code ?? ref
  const current = flaggedAs(lists, refs)

  const all: MenuEntry[] = [
    {
      type: 'item',
      label: t`在图上打开`,
      hint: canOpen ? undefined : t`没有图表`,
      disabled: refs.length !== 1,
      onSelect: () => open(refs[0]),
    },
    { type: 'separator' },
    {
      type: 'submenu',
      label: t`复制到列表`,
      entries: others.length
        ? others.map((item): MenuEntry => ({
            type: 'item',
            label: item.name,
            onSelect: () => moveTo(item, true, refs),
          }))
        : [{ type: 'item', label: t`没有别的列表`, disabled: true, onSelect: () => {} }],
    },
    {
      type: 'submenu',
      label: t`移到列表`,
      entries: others.length
        ? others.map((item): MenuEntry => ({
            type: 'item',
            label: item.name,
            onSelect: () => moveTo(item, false, refs),
          }))
        : [{ type: 'item', label: t`没有别的列表`, disabled: true, onSelect: () => {} }],
    },
    {
      type: 'submenu',
      label: t`移到分组`,
      entries: [
        {
          type: 'item',
          label: t({ message: '不分组', context: '分组' }),
          onSelect: () => placeInto(null, refs, t({ message: '不分组', context: '分组' })),
        },
        ...(sections.length ? [{ type: 'separator' } as const] : []),
        ...sections.map((section): MenuEntry => ({
          type: 'item',
          label: watchlistName(section),
          onSelect: () => placeInto(section.id, refs, watchlistName(section)),
        })),
      ],
    },
    {
      type: 'item',
      label: t`在上面加分组`,
      disabled: refs.length !== 1,
      onSelect: () => addSection(expand(refs)[0]),
    },
    // 不靠拖也能排顺序（WCAG 2.5.7 拖动动作要有单指针的替代）；挡住时点了说为什么。
    {
      type: 'item',
      label: t`上移一行`,
      keys: hotkeyKeys('watchlist.moveUp'),
      disabled: block === null && stepPlace(watchlistGroups(list), new Set(expand(refs)), 'up') === null,
      onSelect: () => nudge('up', refs),
    },
    {
      type: 'item',
      label: t`下移一行`,
      keys: hotkeyKeys('watchlist.moveDown'),
      disabled: block === null && stepPlace(watchlistGroups(list), new Set(expand(refs)), 'down') === null,
      onSelect: () => nudge('down', refs),
    },
    {
      type: 'item',
      label: refs.length > 1 ? t`从列表移除 ${plural(refs.length, { other: '# 个' })}` : t`从列表移除`,
      keys: hotkeyKeys('watchlist.remove'),
      onSelect: () => remove(refs),
    },
    // 照 TradingView 自选的 Flag symbol：一个品种一种颜色，每种颜色自成一张列表（kit/watchlists.ts 的 flag 动作）。
    {
      type: 'submenu',
      label: t`旗标`,
      entries: [
        ...FLAG_COLORS.map((color): MenuEntry => ({
          type: 'item',
          label: flagName(color),
          icon: <Flag className={`kc-flag-icon is-flag-${color}`} aria-hidden="true" />,
          checked: current === color,
          onSelect: () => flag(refs, color),
        })),
        { type: 'separator' },
        {
          type: 'item',
          label: t`摘掉旗标`,
          disabled: refs.every((ref) => flagOf(lists, ref) === null),
          onSelect: () => flag(refs, null),
        },
      ],
    },
    {
      type: 'item',
      label: t`笔记…`,
      disabled: refs.length !== 1,
      onSelect: () => ctx.openPanelDialog('symbolNote', { symbol: refs[0] }),
    },
    { type: 'separator' },
    // 照 OpenMarket：在这个品种上建告警，填好现价，不管图上开着什么。
    {
      type: 'item',
      label: t`添加提醒…`,
      disabled: refs.length !== 1,
      onSelect: () => ctx.openDialog({ type: 'alert', symbol: refs[0] }),
    },
  ]
  const pick = (label: string): MenuEntry[] =>
    all.filter((entry) => (entry.type === 'item' || entry.type === 'submenu') && entry.label === label)
  return [
    {
      type: 'swatches',
      label: refs.length === 1 ? t`旗标 ${codeOf(refs[0])}` : t`旗标`,
      keys: hotkeyKeys('watchlist.flag'),
      options: FLAG_COLORS.map((color) => ({
        label: flagName(color),
        className: `is-flag-${color}`,
        checked: current === color,
        // 再点已有的那种颜色就摘掉（Flag/Unflag）。
        onSelect: () => flag(refs, current === color ? null : color),
      })),
    },
    { type: 'separator' },
    ...pick(t`复制到列表`).map((entry): MenuEntry =>
      entry.type === 'submenu' ? { ...entry, label: t`加到列表` } : entry,
    ),
    ...pick(t`笔记…`),
    ...pick(t`添加提醒…`),
    { type: 'separator' },
    ...pick(t`在上面加分组`),
    { type: 'item', label: t`添加品种…`, onSelect: onAdd },
    { type: 'separator' },
    ...pick(t`移到列表`),
    ...pick(t`移到分组`),
    ...pick(t`上移一行`),
    ...pick(t`下移一行`),
    ...pick(t`在图上打开`),
    { type: 'separator' },
    ...all.filter((entry) => entry.type === 'item' && entry.keys === hotkeyKeys('watchlist.remove')),
  ]
}
