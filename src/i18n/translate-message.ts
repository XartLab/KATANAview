// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'

/**
 * 包里（ledger、execution）给的消息描述符（docs/contributing/i18n.md「包里的文案」）：values 里的值可以又是一条消息，
 * 先翻里层再填进外层。没有译文的显示描述符里的中文源文。
 */
export type PackageMessage = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number | PackageMessage>>
}

/** 线协议里带过来的文字：字符串原样给，消息描述符翻成当前语言（worker 里不能用宏，文字在主线程翻）。 */
export function messageText(message: PackageMessage | string): string {
  return typeof message === 'string' ? message : translateMessage(message)
}

export function translateMessage(message: PackageMessage): string {
  const values: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(message.values ?? {})) {
    values[name] = typeof value === 'object' ? translateMessage(value) : value
  }
  // 描述符已经带着稳定的 id 和源文（提取在包里完成），这里只查表：整个对象传进去，不重新拼字面量
  const descriptor: MessageDescriptor = { id: message.id, message: message.message, values }
  return i18n._(descriptor)
}
