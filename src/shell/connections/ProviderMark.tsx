// SPDX-License-Identifier: AGPL-3.0-only
import { venueById, venueByWord } from '@katanaview/market/catalog'
import { Bot, ChartCandlestick, Database, FileCode2, FlaskConical, type LucideProps } from 'lucide-react'
import { CUSTOM_API, providerInfo } from '../../connections/connect/connection'
import { CUSTOM_PROVIDER } from '../../connections/connect/connection-list'
import { hasVenueLogo, VenueLogo } from '../../ui/VenueLogo'
import alpaca from './brand/alpaca.svg'
import bit from './brand/bit.png'
import qmt from './brand/qmt.png'
import tdx from './brand/tdx.png'

/** 本机模拟账户在连接表和添加页里的标识（它不是数据源，没有提供方 id）。 */
export const PAPER = '@paper'

// 提供方的图标，连接表、添加页、绑定窗共用。交易所用 web3icons；券商与软件用各家官网的图标（出处见 THIRD_PARTY_NOTICES.md，
// 商标归各自所有，只用来标识）；没有品牌的（A 股公开数据、本机模拟、自定义 API……）用统一的线条图标。不退回字母块。
const BRANDS: Partial<Record<string, string>> = { alpaca, bit, qmt, 'tdx-local': tdx }

function LineIcon({ provider, ...props }: { provider: string } & LucideProps) {
  if (provider === PAPER || provider === 'sim') return <FlaskConical {...props} />
  if (provider === CUSTOM_API || provider === CUSTOM_PROVIDER) return <FileCode2 {...props} />
  if (providerInfo(provider).process) return <Bot {...props} />
  return provider === 'ashare' ? <ChartCandlestick {...props} /> : <Database {...props} />
}

export function ProviderMark({ provider, size = 28 }: { provider: string; size?: number }) {
  // 提供方 id 是小写的（okx），场所目录的 id 是大写的（OKX），所以先按小写的搜索主词找。
  const venue = venueByWord(provider) ?? venueById(provider)
  if (venue && hasVenueLogo(venue)) return <VenueLogo venue={venue} size={size} />
  const style = { width: size, height: size }
  const brand = BRANDS[provider]
  if (brand)
    return (
      <span className="kc-conn-mark" data-brand={provider} style={style} aria-hidden="true">
        <img src={brand} alt="" />
      </span>
    )
  return (
    <span className="kc-conn-mark" style={style} aria-hidden="true">
      <LineIcon provider={provider} size={size * 0.55} strokeWidth={1.5} />
    </span>
  )
}
