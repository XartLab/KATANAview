// SPDX-License-Identifier: AGPL-3.0-only
/** 估图上的名字有多宽（px，12px 的字）：中文一个字 12，别的 7。摆名字时躲开别的名字用，不用量真的。 */
export function labelWidth(name: string): number {
  let sum = 0
  for (const char of name) sum += char.charCodeAt(0) > 255 ? 12 : 7
  return sum
}
