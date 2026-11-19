// SPDX-License-Identifier: AGPL-3.0-only
import type { PineDiagnostic } from '@katanaview/pine-wasm'

// 脚本编辑器的纯逻辑（#2151 第 3 步）：改名的替换怎么套到文本上、诊断怎么在编辑器里指到位置。

/** 把改名的替换（[起, 止, 新文字]，UTF-16 偏移，按位置排、互不重叠）套到文本上。 */
export function applyEdits(source: string, edits: readonly (readonly [number, number, string])[]): string {
  let result = ''
  let at = 0
  for (const [from, to, text] of edits) {
    result += source.slice(at, from) + text
    at = to
  }
  return result + source.slice(at)
}

/** 偏移 → 第几行第几列（都从 1 起，列按 UTF-16 单元数）。 */
export function lineColumn(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(0, Math.min(offset, source.length)))
  const line = before.split('\n').length
  return { line, column: before.length - before.lastIndexOf('\n') }
}

/** 诊断的位置：引擎交回的 offset 已经是 UTF-16 偏移（实测：前面有表情时跟 String.indexOf 的结果一致，2026-11-19），夹在文本长度里就能用在选区上。 */
export function diagnosticRange(source: string, diagnostic: PineDiagnostic): [number, number] {
  const clamp = (offset: number) => Math.max(0, Math.min(offset, source.length))
  return [clamp(diagnostic.range.start.offset), clamp(diagnostic.range.end.offset)]
}
