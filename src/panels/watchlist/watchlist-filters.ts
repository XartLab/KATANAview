// SPDX-License-Identifier: AGPL-3.0-only
import {
  CATEGORIES,
  PRODUCTS,
  categoryName,
  productName,
  venueById,
  type Category,
  type ProductType,
} from '@katanaview/market/catalog'
import { msg } from '@lingui/core/macro'
import { i18n, type MessageDescriptor } from '@lingui/core'
import { translateText } from '../../i18n/translate-message'
import type { MenuEntry, PanelContext } from '../kit/types'
import { BOARD_KEYS, boardsValue, parseBoards, type BoardKey } from '../kit/symbol/watchlist-model'
import { BOARD_NAME } from '../kit/table/cn-columns'

// 自选的筛选 chip（照 OpenMarket 控制条的 Asset class、Exchanges、Market type）：每个 chip 一个设置项，'all' 是不限。
// 选项只列列表里有的（交易所照 OpenMarket 也是这样）；正选着的那一项不在列表里了也留着，好取消。
// 板块是多选（TSP W10：主板、创业板、科创板、北交所、ETF 可以同时选几个）：设置值是逗号隔开的几个，勾一项菜单不关，好连着勾。

export type FilterKind = 'assetClass' | 'venue' | 'product' | 'board'

const ALL_LABEL: Record<FilterKind, MessageDescriptor> = {
  assetClass: msg`全部资产`,
  venue: msg`全部交易所`,
  product: msg`全部类型`,
  board: msg`全部板块`,
}

const optionName = (kind: FilterKind, id: string) =>
  kind === 'board'
    ? i18n._(BOARD_NAME[id as BoardKey] ?? id)
    : kind === 'assetClass'
      ? translateText(categoryName(id as Category))
      : kind === 'product'
        ? translateText(productName(id as ProductType))
        : translateText(venueById(id)?.name ?? id)

const allOptions = (kind: FilterKind): string[] =>
  kind === 'assetClass'
    ? CATEGORIES.map(([id]) => id).filter((id) => id !== 'all')
    : kind === 'product'
      ? PRODUCTS.map(([id]) => id)
      : kind === 'board'
        ? [...BOARD_KEYS]
        : []

export const filterValue = (ctx: PanelContext, kind: FilterKind): string => String(ctx.settings[kind] ?? 'all')

/** 这个筛选开着没有（板块选了一个以上也算）。 */
export const filterOn = (ctx: PanelContext, kind: FilterKind): boolean =>
  kind === 'board' ? parseBoards(ctx.settings.board).length > 0 : filterValue(ctx, kind) !== 'all'

/** chip 上写的字：不限时写「全部…」，否则写选中的那一项；板块选了两个写两个名字，更多写「N 个板块」。 */
export function filterLabel(ctx: PanelContext, kind: FilterKind): string {
  if (kind === 'board') {
    const boards = parseBoards(ctx.settings.board)
    if (boards.length === 0) return i18n._(ALL_LABEL.board)
    if (boards.length <= 2) return boards.map((id) => optionName('board', id)).join(i18n._(msg`、`))
    return i18n._(msg({ message: `${boards.length} 个板块`, context: '交易板块' }))
  }
  const value = filterValue(ctx, kind)
  return value === 'all' ? i18n._(ALL_LABEL[kind]) : optionName(kind, value)
}

/** 板块的菜单：「全部板块」清掉，下面每个板块一个勾，勾了菜单不关。 */
function boardEntries(ctx: PanelContext, present: readonly string[] | null): MenuEntry[] {
  const picked = parseBoards(ctx.settings.board)
  const options = present ?? BOARD_KEYS
  const ids = BOARD_KEYS.filter((id) => options.includes(id) || picked.includes(id))
  const set = (boards: readonly BoardKey[]) => ctx.dispatch({ type: 'set', key: 'board', value: boardsValue(boards) })
  return [
    { type: 'item', label: i18n._(ALL_LABEL.board), checked: picked.length === 0, onSelect: () => set([]) },
    ...(ids.length ? [{ type: 'separator' } as const] : []),
    ...ids.map((id): MenuEntry => ({
      type: 'item',
      label: optionName('board', id),
      checked: picked.includes(id),
      keep: true,
      onSelect: () => set(picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id]),
    })),
  ]
}

/** present：列表里有的选项；null 是不知道（品种目录还没到），列全部。 */
export function filterEntries(ctx: PanelContext, kind: FilterKind, present: readonly string[] | null): MenuEntry[] {
  if (kind === 'board') return boardEntries(ctx, present)
  const value = filterValue(ctx, kind)
  const options = present ?? allOptions(kind)
  const ids = value !== 'all' && !options.includes(value) ? [...options, value] : options
  const select = (id: string) => ctx.dispatch({ type: 'set', key: kind, value: id })
  return [
    { type: 'item', label: i18n._(ALL_LABEL[kind]), checked: value === 'all', onSelect: () => select('all') },
    ...(ids.length ? [{ type: 'separator' } as const] : []),
    ...ids.map((id): MenuEntry => ({
      type: 'item',
      label: optionName(kind, id),
      checked: value === id,
      onSelect: () => select(id),
    })),
  ]
}
