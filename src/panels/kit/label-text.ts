// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'

/** 列、工具的名字：静态表里是消息描述符（msg），按当前界面语言翻；其余面板仍是中文字符串，原样给。 */
export function labelText(label: string | MessageDescriptor): string {
  return typeof label === 'string' ? label : i18n._(label)
}

/** 名字的源文（中文）：给 Agent 的 schema 用，不随界面语言变。描述符带的 message 就是源文。 */
export function sourceText(label: string | MessageDescriptor): string {
  return typeof label === 'string' ? label : (label.message ?? label.id)
}

/** 按列 id 找名字：没有这一列时是 undefined。 */
export function columnLabel(
  columns: readonly { id: string; label: string | MessageDescriptor }[] | undefined,
  id: string,
): string | undefined {
  const spec = columns?.find((column) => column.id === id)
  return spec ? labelText(spec.label) : undefined
}

/** 选项表（枚举、分段）的名字同 labelText：给 Select、Segmented 的是字符串。 */
export function optionsText(
  options: readonly (readonly [string, string | MessageDescriptor])[],
): (readonly [string, string])[] {
  return options.map(([id, label]) => [id, labelText(label)] as const)
}
