// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 给用户看的文字的消息描述符（#1537、#1541）：包不引 Lingui 运行时（发布到 npm 的包不加依赖），文字写成带 i18n 注释（行内块注释，内容是 i18n）的
 * `{ id, message }`，Lingui 的抽取器照样抽进文案目录，应用里渲染时用 `i18n._(描述符)` 翻。id 以 `market.` 开头，必须是字符串字面量；
 * message 是中文源文，占位符写 `{名字}`。values 的值可以又是一条消息，应用侧先翻里层再填进外层。形状同 `@katanaview/ledger` 的 Message。
 */
export type Message = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number | Message>>
}

/**
 * 给人看的一段话：专名、数据源给的原话（交易所的报错）是字符串，不翻译；我们自己写的说明是消息描述符，界面按语言翻。
 * 线上的说明字段（数据源的名字、范围、说明、能力缺失的原因）都是这个类型。
 */
export type Text = string | Message

/** 线上收到的值是不是一条消息描述符（只认这三个键）。 */
export const isMessage = (value: unknown): value is Message =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { id?: unknown }).id === 'string' &&
  typeof (value as { message?: unknown }).message === 'string' &&
  Object.keys(value).every((key) => key === 'id' || key === 'message' || key === 'values')

/** 文字的中文源文（字符串原样返回）。 */
export const textOf = (text: Text): string => (typeof text === 'string' ? text : messageText(text))

/** 消息的中文源文，占位符填上值（里层的消息也展开）：写日志、做搜索词、按文字归类用，不翻译。 */
export function messageText(message: Message): string {
  const { values } = message
  return message.message.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = values?.[name]
    if (value === undefined) return whole
    return typeof value === 'object' ? messageText(value) : String(value)
  })
}
