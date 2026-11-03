// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'

/**
 * 状态里的一句界面文字（#1536）：要翻的存消息描述符（msg 写的），读的时候再翻，切语言后下一次读就是新的语言；
 * 服务、Agent 等别处来的原文（服务回的错误说明）照原样存字符串。
 */
export type Text = MessageDescriptor | string

/** 现在的界面语言里的字：给渲染时用（描述符经 i18n._ 翻，字符串原样）。 */
export const textOf = (text: Text): string => (typeof text === 'string' ? text : i18n._(text))

/** 下拉、多选的选项表：选项名翻成当前语言（选项的 id 不动）。 */
export const textOptions = (options: readonly (readonly [string, Text])[]): (readonly [string, string])[] =>
  options.map(([id, text]) => [id, textOf(text)])
