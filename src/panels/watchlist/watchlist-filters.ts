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
import type { BoardKey } from '../kit/watchlist-model'
import { BOARD_KEYS, BOARD_NAME } from '../kit/cn-columns'

// 自选的筛选 chip（照 OpenMarket 控制条的 Asset class、Exchanges、Market type）：每个 chip 一个设置项，'all' 是不限。
// 选项只列列表里有的（交易所照 OpenMarket 也是这样）；正选着的那一项不在列表里了也留着，好取消。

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

/** chip 上写的字：不限时写「全部…」，否则写选中的那一项。 */
export function filterLabel(ctx: PanelContext, kind: FilterKind): string {
  const value = filterValue(ctx, kind)
  return value === 'all' ? i18n._(ALL_LABEL[kind]) : optionName(kind, value)
}

/** present：列表里有的选项；null 是不知道（品种目录还没到），列全部。 */
export function filterEntries(ctx: PanelContext, kind: FilterKind, present: readonly string[] | null): MenuEntry[] {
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
