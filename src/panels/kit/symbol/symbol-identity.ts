// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { isCnVenue, parseSymbolRef, productName, venueById, type ProductType } from '@katanaview/market/catalog'
import { translateText } from '../../../i18n/translate-message'

// 品种的身分（#1645）：同一个品种在图表、自选、市场深度、品种详情里写同一个名字，悬停说同一句话。
// 显示名只有一个来源：品种 id 拆出的显示代码（永续带 .P，跟 TradingView 的永续写法一致；决策记录 0044 的 -PERP 后缀在这里换成 .P）。
// 目录里的 Instrument.code 是数据源按同一规则填的，symbol-identity.test.ts 守着两边一致；这里不读它，免得两处各算一份。

/** 品种在界面上的名字：BTCUSDT、BTCUSDT.P。 */
export const symbolCode = (ref: string): string => parseSymbolRef(ref).code

type TipInstrument = {
  product?: ProductType | null
  quote?: string | null
  venue?: string | null
  name?: string | null
}

/** A 股的中文简称（广东鸿图）；别的市场、没有简称、目录没到时是 null。图例与页签在代码前写它。 */
export const cnName = (instrument?: Pick<TipInstrument, 'venue' | 'name'> | null): string | null =>
  instrument?.name && instrument.venue && isCnVenue(instrument.venue) ? instrument.name : null

/** 品种 id 是 A 股（沪深北）吗：图表的一字板按参考昨收判涨跌停只对它开。 */
export const isAshareRef = (ref: string): boolean => {
  const venue = parseSymbolRef(ref).venue
  return venue != null && isCnVenue(venue.id)
}

/** 品种在图例与页签上的标题：A 股「广东鸿图 002101」，别的市场只有代码。 */
export const symbolTitle = (code: string, instrument?: Pick<TipInstrument, 'venue' | 'name'> | null): string => {
  const name = cnName(instrument)
  return name ? `${name} ${code}` : code
}

/**
 * 悬停在品种名上的说明：名字 · 产品类型 · 交易所 · 计价币。永续写「永续合约」并点明 .P 的意思；
 * 目录里没有这个品种（数据源没连）时只有名字与交易所，不猜产品。交易所取目录里的，没有就取品种 id 里的。
 */
export function symbolTip(ref: string, instrument?: TipInstrument | null): string {
  const parsed = parseSymbolRef(ref)
  const venue = (instrument?.venue ? venueById(instrument.venue) : undefined) ?? parsed.venue
  const product = instrument?.product ?? (parsed.code.endsWith('.P') ? 'perp' : null)
  const quote = instrument?.quote
  return [
    symbolTitle(parsed.code, instrument),
    product === 'perp'
      ? t({ message: '永续合约（.P）', context: 'tooltip' })
      : product
        ? translateText(productName(product))
        : null,
    venue ? translateText(venue.name) : (instrument?.venue ?? null),
    quote ? t`计价 ${quote}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}
