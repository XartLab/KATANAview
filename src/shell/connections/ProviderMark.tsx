// SPDX-License-Identifier: AGPL-3.0-only
import { venueById } from '@katanaview/market/catalog'
import { Bot, FileCode2, FlaskConical } from 'lucide-react'
import { CUSTOM_API, providerInfo, providerName } from '../../connections/connect/connection'
import { CUSTOM_PROVIDER } from '../../connections/connect/connection-list'
import { VenueLogo } from '../../ui/VenueLogo'

/** 模拟盘账户在连接表和添加页里的标识（它不是数据源，没有提供方 id）。 */
export const PAPER = '@paper'

// 提供方的标识：有牌子的画牌子，没有的画一个图标或名字的头一个字。连接表与添加页共用。
export function ProviderMark({ provider, name }: { provider: string; name?: string }) {
  const venue = venueById(provider)
  if (venue) return <VenueLogo venue={venue} size={20} />
  return (
    <span className="kc-venue-mark kc-conn-mark" aria-hidden="true">
      {provider === PAPER || provider === 'sim' ? (
        <FlaskConical />
      ) : provider === CUSTOM_API || provider === CUSTOM_PROVIDER ? (
        <FileCode2 />
      ) : providerInfo(provider).process ? (
        <Bot />
      ) : (
        (name ?? providerName(provider)).slice(0, 1)
      )}
    </span>
  )
}
