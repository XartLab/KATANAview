// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'

// 设置项的名字、提示这类静态表里的文字：字面字符串，或 msg 描述符（切语言时才翻，见 docs/contributing/i18n.md「模块级的静态表」）。
// 模块顶层不写 t；存描述符，用的地方用 textOf 翻。
export type Text = string | MessageDescriptor

/** 渲染处（或调用时）把 Text 翻成当前语言；字符串原样给。 */
export const textOf = (text: Text): string => (typeof text === 'string' ? text : i18n._(text))

/** 下拉、多选的选项表：选项名翻成当前语言（选项的 id 不动）。 */
export const textOptions = (options: readonly (readonly [string, Text])[]): (readonly [string, string])[] =>
  options.map(([id, text]) => [id, textOf(text)])
