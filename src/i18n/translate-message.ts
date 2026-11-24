// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { isMessage, messageText, type Message } from '@katanaview/market/wire/message'

/**
 * 包里（ledger、execution）给的消息描述符（docs/contributing/i18n.md「包里的文案」）：values 里的值可以又是一条消息，
 * 先翻里层再填进外层。没有译文的显示描述符里的中文源文。
 */
export type PackageMessage = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number | PackageMessage>>
}

export function translateMessage(message: PackageMessage): string {
  // 还没激活语言（画图 Worker 里没有目录、单测没引入 i18n）：显示中文源文，不抛。
  if (!i18n.locale) return messageText(message as Message)
  const values: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(message.values ?? {})) {
    values[name] = typeof value === 'object' ? translateMessage(value) : value
  }
  // 描述符已经带着稳定的 id 和源文（提取在包里完成），这里只查表：整个对象传进去，不重新拼字面量
  const descriptor: MessageDescriptor = { id: message.id, message: message.message, values }
  return i18n._(descriptor)
}

/** 线上的一段话：专名、数据源给的原话是字符串，我们自己写的说明是消息描述符（worker 里不能用宏，文字在主线程翻）。 */
export const translateText = (text: string | PackageMessage): string =>
  typeof text === 'string' ? text : translateMessage(text)

/** 值里所有的消息描述符都换成翻好的字符串后的类型（其余原样）。 */
export type Translated<T> = T extends PackageMessage
  ? string
  : T extends readonly (infer Item)[]
    ? Translated<Item>[]
    : T extends object
      ? { [Key in keyof T]: Translated<T[Key]> }
      : T

/**
 * 服务回的结果里夹着的消息描述符（拒绝原因、风控读数的说明、存储状态的原因……）在到达前端的地方一次翻完：
 * 下游收到的是字符串，不用各处再认一遍。翻的是到达那一刻的界面语言。
 */
export function translateDeep<T>(value: T): Translated<T> {
  if (isMessage(value)) return translateMessage(value) as Translated<T>
  if (Array.isArray(value)) return value.map(translateDeep) as Translated<T>
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, translateDeep(item)])) as Translated<T>
  return value as Translated<T>
}
