// SPDX-License-Identifier: AGPL-3.0-only
import type { PineDiagnostic } from '@katanaview/pine-wasm'
import { scriptFingerprint } from '../../analysis/script/library'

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

export type EditorDraft = { script: string; previousHash: string; previous?: string }

/** 草稿只存最新正文与已保存版本指纹，避免在 localStorage 中把大脚本重复存两份。 */
export function encodeDraft(script: string, previousHash: string): string {
  return JSON.stringify({ previousHash, script })
}

/** 浏览器里存的一小份对象；没存过、存坏了都当没有。 */
export function storedObject(raw: string | null): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw ?? '')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 读回草稿：兼容旧格式 `{ previous, script }` 与去重后的 `{ previousHash, script }`。 */
export function decodeDraft(raw: string | null): EditorDraft | null {
  const draft = storedObject(raw)
  if (typeof draft?.script !== 'string') return null
  if (typeof draft.previousHash === 'string' && draft.previousHash !== '')
    return { script: draft.script, previousHash: draft.previousHash }
  if (typeof draft.previous === 'string')
    return { script: draft.script, previous: draft.previous, previousHash: scriptFingerprint(draft.previous) }
  return null
}

export type RuntimeErrorProblem = {
  from: number
  to: number
  message: string
  severity: 'error'
  fix: null
}

/** 从图上回测报错（「第 N 行：原因」或「Line N: reason」）定位源码对应行的非空范围。 */
export function runtimeErrorProblem(source: string, raw: string): RuntimeErrorProblem | null {
  const trimmed = raw.trim()
  if (!trimmed || !source) return null
  const match = /^(?:第\s*(\d+)\s*行|line\s+(\d+))\s*[：:]\s*(.+)$/i.exec(trimmed)
  if (!match) return null
  const lineNum = Number(match[1] ?? match[2])
  const detail = match[3].trim()
  if (!Number.isInteger(lineNum) || lineNum < 1 || !detail) return null
  const lines = source.split('\n')
  if (lineNum > lines.length) return null
  let offset = 0
  for (let i = 0; i < lineNum - 1; i++) offset += lines[i].length + 1
  const line = lines[lineNum - 1]
  const lead = line.length - line.trimStart().length
  const body = line.trimEnd()
  const from = offset + Math.min(lead, body.length)
  const to = Math.max(from, offset + body.length)
  return { from, to, message: detail, severity: 'error', fix: null }
}
