// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { Bell, CirclePlus, FolderPlus, ListPlus, Plus, StickyNote } from 'lucide-react'
import { hotkeyKeys } from '../../hotkeys/match'
import type { MenuEntry } from '../kit/types'
import { flagName, watchlistName } from '../kit/watchlist-name'
import { FLAG_COLORS, watchlistGroups, watchlistSymbols, type Watchlist } from '../kit/watchlists'
import { stepPlace } from './watchlist-order'
import { flaggedAs, type MenuModel } from './watchlist-menu-entries'

// 行的右键菜单，次序照 TradingView 自选原版（tradingview.com/chart，2026-11-11 实操右键一行）：Flag/Unflag 一行加七个色点，
// 然后 Add … to watchlist ›（每个列表一个勾选框，点了加进去或去掉、菜单不关，最后「新建列表…」）、Add … to compare、Add note for …，分隔线，
// Add section、Add symbol。原版没有「移除」（悬停的 ×、Delete 键管）、移到列表 / 分组、提醒、在图上打开，这些拿掉；
// 上移、下移原版也没有，留在最后一组：拖动要有不靠拖的替代（WCAG 2.5.7）。
// 多选时原版未登录看不到，照 OpenTrader（src/window/right-rail/WatchlistContextMenu.tsx，eee20f8）：文字改成「所选」，
// 「加到自选」里一个列表只含其中一部分品种时勾选框旁写一条横线，对比超过 10 个没有，笔记只有选一个品种时有。

/** 一次最多对比几个（OpenTrader：超过 10 个没有这一行）。 */
export const MAX_COMPARE = 10

export function rowMenuEntries(model: MenuModel, refs: readonly string[]): MenuEntry[] {
  const { ctx, list, lists, groups, actions, block, canOpen, host, onAdd } = model
  const { expand, flag, nudge, addSection, report } = actions
  const codeOf = (ref: string) => groups.flatMap((group) => group.rows).find((row) => row.ref === ref)?.code ?? ref
  const current = flaggedAs(lists, refs)
  const many = refs.length > 1
  const code = many ? '' : codeOf(refs[0])
  const all = expand(refs)
  // 加到自选的目标：当前列表在前，别的按名字排；旗标列表不列（它们是旗标的副产品）。
  const targets: Watchlist[] = [
    ...lists.filter((item) => !item.flag && !item.deleted && item.id === list.id),
    ...lists
      .filter((item) => !item.flag && !item.deleted && item.id !== list.id)
      .sort((a, b) => watchlistName(a).localeCompare(watchlistName(b), undefined, { numeric: true })),
  ]
  const held = (target: Watchlist): 'all' | 'some' | 'none' => {
    const symbols = new Set(watchlistSymbols(target))
    const n = all.filter((ref) => symbols.has(ref)).length
    return n === 0 ? 'none' : n === all.length ? 'all' : 'some'
  }
  // 点一个列表：它含全部就都去掉，否则把缺的补进去。
  const toggleIn = (target: Watchlist) => {
    const symbols = new Set(watchlistSymbols(target))
    const result =
      held(target) === 'all'
        ? host.watchlistAction({ type: 'remove', list: target.id, symbols: all })
        : host.watchlistAction({ type: 'add', list: target.id, symbols: all.filter((ref) => !symbols.has(ref)) })
    if (!result.ok) report(result.message, true)
  }
  const compareOn = refs.length <= MAX_COMPARE
  return [
    {
      type: 'swatches',
      label: many ? t`旗标/摘旗所选` : t`旗标/摘旗 ${code}`,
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
    {
      type: 'submenu',
      label: many ? t`所选加到自选` : t`加 ${code} 到自选`,
      icon: <ListPlus aria-hidden="true" />,
      entries: [
        ...targets.map((target): MenuEntry => ({
          type: 'item',
          label: watchlistName(target),
          checked: held(target) === 'all',
          hint: held(target) === 'some' ? '—' : undefined,
          keepOpen: true,
          onSelect: () => toggleIn(target),
        })),
        ...(targets.length ? [{ type: 'separator' } as const] : []),
        {
          type: 'item',
          label: t`新建列表…`,
          onSelect: () => ctx.openPanelDialog('listPrompt', { mode: 'create', symbols: all }),
        },
      ],
    },
    ...(compareOn
      ? [
          {
            type: 'item',
            label: many ? t`所选加到对比` : t`加 ${code} 到对比`,
            icon: <CirclePlus aria-hidden="true" />,
            hint: canOpen ? undefined : t`没有图表`,
            disabled: !canOpen,
            onSelect: () => {
              const result = ctx.dispatch({ type: 'addCompare', symbols: all })
              report(result.message ?? '', !result.ok)
            },
          } satisfies MenuEntry,
        ]
      : []),
    ...(many
      ? []
      : [
          {
            type: 'item',
            label: t`给 ${code} 写笔记`,
            icon: <StickyNote aria-hidden="true" />,
            onSelect: () => ctx.openPanelDialog('symbolNote', { symbol: refs[0] }),
          } satisfies MenuEntry,
        ]),
    { type: 'separator' },
    {
      type: 'item',
      label: t`添加分组`,
      icon: <FolderPlus aria-hidden="true" />,
      onSelect: () => addSection(all[0]),
    },
    { type: 'item', label: t`添加品种`, icon: <Plus aria-hidden="true" />, onSelect: onAdd },
    // 原版行菜单没有；价格提醒原来就从这里建，拿掉就没有入口了，所以留着（单选时）。
    ...(many
      ? []
      : [
          {
            type: 'item',
            label: t`添加提醒…`,
            icon: <Bell aria-hidden="true" />,
            onSelect: () => ctx.openDialog({ type: 'alert', symbol: refs[0] }),
          } satisfies MenuEntry,
        ]),
    { type: 'separator' },
    {
      type: 'item',
      label: t`上移一行`,
      keys: hotkeyKeys('watchlist.moveUp'),
      disabled: block === null && stepPlace(watchlistGroups(list), new Set(all), 'up') === null,
      onSelect: () => nudge('up', refs),
    },
    {
      type: 'item',
      label: t`下移一行`,
      keys: hotkeyKeys('watchlist.moveDown'),
      disabled: block === null && stepPlace(watchlistGroups(list), new Set(all), 'down') === null,
      onSelect: () => nudge('down', refs),
    },
  ]
}
