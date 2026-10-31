// SPDX-License-Identifier: AGPL-3.0-only
import type { Message } from './types.ts'

/** 值是不是一条消息描述符：校验函数返回「消息或解析结果」时用它分开（解析结果里没有 message 字段）。 */
export const isMessage = (value: unknown): value is Message =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { id?: unknown }).id === 'string' &&
  typeof (value as { message?: unknown }).message === 'string' &&
  Object.keys(value).every((key) => key === 'id' || key === 'message' || key === 'values')

/** 消息的中文源文，占位符填上值（里层的消息也展开）：写日志和存进台账的备注用，不翻译。 */
export function messageText(message: Message): string {
  const { values } = message
  return message.message.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = values?.[name]
    if (value === undefined) return whole
    return typeof value === 'object' ? messageText(value) : String(value)
  })
}

/** 把几条消息连成一条，中间用「；」。 */
export function joinMessages(list: readonly Message[]): Message {
  return list.reduce((all, one) => {
    return /*i18n*/ { id: 'ledger.message.join', message: '{all}；{one}', values: { all, one } }
  })
}

/** 把值里所有的消息描述符展开成中文源文（类型也跟着变成 string）：服务到界面的线上仍是字符串，网关的消息在出口处过一遍。 */
export type PlainMessages<T> = T extends Message
  ? string
  : T extends readonly (infer Item)[]
    ? PlainMessages<Item>[]
    : T extends object
      ? { [Key in keyof T]: PlainMessages<T[Key]> }
      : T

export function plainMessages<T>(value: T): PlainMessages<T> {
  if (isMessage(value)) return messageText(value) as PlainMessages<T>
  if (Array.isArray(value)) return value.map(plainMessages) as PlainMessages<T>
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, plainMessages(item)]),
    ) as PlainMessages<T>
  return value as PlainMessages<T>
}
