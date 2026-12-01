// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../i18n/i18n'
import { now } from './clock'
import { providerName, SECRET_FIELDS, type SecretField } from './connection'
import type { ChannelId } from './connection-state'

// 连接窗里「添加」表单和列表用的纯函数（#1458）。

/** 添加表单提供方下拉里「自定义 API…」这一项的值（不是提供方 id：提供方 id 不会以 @ 开头）。 */
export const CUSTOM_PROVIDER = '@custom'

export type ProviderChoice = { id: string; name: string }

/** 添加表单里能选的提供方：已知的（OKX、币安、QMT、Alpaca、本地通达信）加本机服务报的其他数据源（免 key 的公开行情），去重，已知的在前。 */
export function providerChoices(extra: readonly ProviderChoice[]): ProviderChoice[] {
  const known = ['okx', 'binance', 'qmt', 'alpaca', 'tdx-local'].map((id) => ({ id, name: providerName(id) }))
  const seen = new Set(known.map((item) => item.id))
  return [...known, ...extra.filter((item) => !seen.has(item.id) && seen.add(item.id))]
}

/** 通道的名字（灯旁边的字，也是灯的读屏名字的前半）。 */
export function channelName(id: ChannelId): string {
  switch (id) {
    case 'market':
      return t`行情`
    case 'account':
      return t`账户`
    case 'trading':
      return t`能否下单`
  }
}

/** 密钥字段的标签（Passphrase 是 OKX 的叫法；QMT 的两项是桥地址与授权 token）。 */
export function secretLabel(field: SecretField, provider?: string): string {
  if (provider === 'qmt') return field === 'apiKey' ? t`桥地址` : t`授权 Token`
  switch (field) {
    case 'apiKey':
      return 'API Key'
    case 'apiSecret':
      return 'Secret'
    case 'passphrase':
      return 'Passphrase'
  }
}

export type SecretDraft = Record<SecretField, string>
export const EMPTY_SECRETS: SecretDraft = { apiKey: '', apiSecret: '', passphrase: '' }

/** 要填的字段有没有都填了（只看这个提供方要的字段）。 */
export const secretsComplete = (fields: readonly SecretField[], draft: SecretDraft): boolean =>
  fields.every((field) => draft[field].trim() !== '')

/** 一个字段都没填（设置里「不更换密钥」）。 */
export const secretsEmpty = (draft: SecretDraft): boolean => SECRET_FIELDS.every((field) => draft[field] === '')

/** 「测试通过」旁边的时刻（本机时区，时分秒）：让人看得出这是什么时候测的、过时了没有（#1649）。 */
export const testedAt = (): string =>
  new Date(now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
