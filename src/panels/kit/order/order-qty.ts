// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Instrument } from '@katanaview/market/instruments'
import { D } from '@katanaview/ledger'
import { knownInstrument } from '../../../connections/sources/data-sources'
import { appDefaultQty } from '../../../execution/replay-hints'
import { rememberedQty } from './last-qty'

// 下单请求的数量（基础币）在各个下单入口怎么预填、怎么写：下单面板、图上的买卖按钮、右键和「+」菜单、盘口都用这一份，回放和实盘一样。

/** 没填数量时下多少：这个品种上次用的，没用过是它的最小下单量，都没有才是应用的默认值（1 BTC 太大）。 */
export const defaultQty = (ref: string, minQty: string | number | undefined = knownInstrument(ref)?.minQty): string =>
  rememberedQty(ref) ?? (Number(minQty) > 0 ? new D(minQty!).toFixed() : appDefaultQty(ref))

/** 请求数量的单位名：币写币名，股票写股，基金写份。 */
export const baseUnitOf = (instrument: Pick<Instrument, 'kind' | 'category' | 'base'>): string =>
  instrument.kind === 'fund' ? t`份` : instrument.category === 'stocks' ? t`股` : instrument.base

/** 数量带单位：「0.01 BTC」；目录里认不得的品种只写数。 */
export const qtyText = (qty: string, ref: string): string => {
  const known = knownInstrument(ref)
  return known ? `${qty} ${baseUnitOf(known)}` : qty
}
