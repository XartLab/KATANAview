// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { textOf } from '../../../i18n/text'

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
  return spec ? textOf(spec.label) : undefined
}
