// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { now } from '../clock'
import { providerName, type ProviderField } from './connection'
import type { ChannelId } from './connection-state'

// 连接窗里「添加」表单和列表用的纯函数（#1458）。

/** 添加表单提供方下拉里「自定义 API…」这一项的值（不是提供方 id：提供方 id 不会以 @ 开头）。 */
export const CUSTOM_PROVIDER = '@custom'

export type ProviderChoice = { id: string; name: string }

/** 添加表单里能选的提供方：已知的（connection.ts 里声明的）加本机服务报的其他数据源（免 key 的公开行情），去重，已知的在前。 */
export function providerChoices(extra: readonly ProviderChoice[]): ProviderChoice[] {
  const known = ['okx', 'binance', 'qmt', 'bit', 'alpaca', 'tdx-local', 'engine'].map((id) => ({
    id,
    name: providerName(id),
  }))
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

/** 表单里填的值（按提供方声明的 key）。 */
export type FieldDraft = Readonly<Record<string, string>>
export const EMPTY_DRAFT: FieldDraft = {}

/** 必填的项都填了。 */
export const draftComplete = (fields: readonly ProviderField[], draft: FieldDraft): boolean =>
  fields.every((field) => !field.required || (draft[field.key] ?? '').trim() !== '')

/** 一项都没填（设置里「不更换」）。 */
export const draftEmpty = (draft: FieldDraft): boolean => Object.values(draft).every((value) => value === '')

/** 交给服务的值：去掉首尾空白，没填的可选项不带（服务用默认值）。 */
export const draftValues = (fields: readonly ProviderField[], draft: FieldDraft): Record<string, string> =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const value = (draft[field.key] ?? '').trim()
      return value === '' && !field.required ? [] : [[field.key, value]]
    }),
  )

/** 「测试通过」旁边的时刻（本机时区，时分秒）：让人看得出这是什么时候测的、过时了没有（#1649）。 */
export const testedAt = (): string =>
  new Date(now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
