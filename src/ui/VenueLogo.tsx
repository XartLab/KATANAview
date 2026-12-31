// SPDX-License-Identifier: AGPL-3.0-only
import { translateText } from '../i18n/translate-message'
import ExchangeBinance from '@web3icons/react/icons/exchanges/ExchangeBinance'
import ExchangeBitstamp from '@web3icons/react/icons/exchanges/ExchangeBitstamp'
import ExchangeBybit from '@web3icons/react/icons/exchanges/ExchangeBybit'
import ExchangeCoinbase from '@web3icons/react/icons/exchanges/ExchangeCoinbase'
import ExchangeGateIo from '@web3icons/react/icons/exchanges/ExchangeGateIo'
import ExchangeOkx from '@web3icons/react/icons/exchanges/ExchangeOkx'
import ExchangeUpbit from '@web3icons/react/icons/exchanges/ExchangeUpbit'
import NetworkHyperEvm from '@web3icons/react/icons/networks/NetworkHyperEvm'
import type { Venue } from '@katanaview/market/catalog'

// 交易所 logo 用开源的 web3icons（MIT）的 background 款（方块底，和 OpenMarket 的列表一样）。
// 库里没有的（Deribit、Bitfinex、BitMEX、CME、各证券交易所）退回字母块。

const LOGOS: Partial<Record<string, typeof ExchangeBinance>> = {
  binance: ExchangeBinance,
  bitstamp: ExchangeBitstamp,
  bybit: ExchangeBybit,
  coinbase: ExchangeCoinbase,
  gate: ExchangeGateIo,
  okx: ExchangeOkx,
  upbit: ExchangeUpbit,
  hyperliquid: NetworkHyperEvm,
}

/** 有没有这家的牌子（没有的会退回字母块）。 */
export const hasVenueLogo = (venue: Venue): boolean => LOGOS[venue.word] !== undefined

export function VenueLogo({ venue, size = 18 }: { venue: Venue; size?: number }) {
  const Logo = LOGOS[venue.word]
  const style = { width: size, height: size }
  if (!Logo)
    return (
      <span
        className="kc-venue-mark"
        // 字最小 10px：块也跟着不小于 12px，汉字才放得下。
        style={{ width: Math.max(12, size), height: Math.max(12, size), fontSize: Math.max(10, size / 2) }}
        aria-hidden="true"
      >
        {translateText(venue.mark)}
      </span>
    )
  // OKX 的方块款里是整个字标，缩到几十像素糊成一条；用它的应用图标款：黑底上只放字标里的那个 X（裁同一份矢量，x 15.6–21、y 9.3–14.7）。
  if (Logo === ExchangeOkx)
    return (
      <span className="kc-venue-logo is-okx" style={{ ...style, background: '#000', color: '#fff' }} aria-hidden="true">
        <Logo variant="mono" viewBox="15.6 9.3 5.4 5.4" size={size} />
      </span>
    )
  return (
    <span className="kc-venue-logo" style={style} aria-hidden="true">
      <Logo variant="background" size={size} />
    </span>
  )
}
