// SPDX-License-Identifier: AGPL-3.0-only
import type { JsonValue } from '@katana/widget-sdk'

/** 设置里存的部件参数（JSON 文本）的最大字符数：设置字段的 maxLength 与 setParams 的合并结果都按它。 */
export const MAX_PARAMS_CHARS = 4000

/** 解析设置里的参数文本：不是 JSON 对象就当空。 */
export function parseParams(text: unknown): Record<string, JsonValue> {
  if (typeof text !== 'string' || text === '') return {}
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, JsonValue>)
      : {}
  } catch {
    return {}
  }
}

/** 把部件给的一小块改动合并进现有参数：值是 null 的键删掉；合并后太长就拒。返回要存的文本。 */
export function mergeParams(current: Record<string, JsonValue>, patch: Record<string, JsonValue>): string {
  const next: Record<string, JsonValue> = { ...current }
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) delete next[name]
    else next[name] = value
  }
  const text = Object.keys(next).length === 0 ? '' : JSON.stringify(next)
  if (text.length > MAX_PARAMS_CHARS) throw new Error(`部件参数超过 ${MAX_PARAMS_CHARS} 个字符`)
  return text
}
