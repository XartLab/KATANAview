// SPDX-License-Identifier: AGPL-3.0-only
import type { PineDiagnostic } from '@katanaview/pine-wasm'
import { t } from '@lingui/core/macro'

// 对齐 packages/pine-wasm/upstream/src/pine/syntax/token.rs 中 Limits::default() 的硬上限，
// 让前端在保存、校验与报错前先给出中文提示，不改动 Rust/WASM 引擎。
export const PINE_MAX_SOURCE_CHARS = 500_000
export const PINE_MAX_TOKENS = 50_000
export const PINE_MAX_AST_NODES = 100_000

/** Unicode 标量值个数（对齐 Rust `str::chars().count()`，代理对计作 1 个字符）。 */
export function unicodeCharCount(source: string): number {
  let count = 0
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < source.length) {
      const next = source.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
    }
    count++
  }
  return count
}

/** 超过引擎源码字符上限时返回中文说明；未超限返回 null。 */
export function pineSourceLimitError(source: string): string | null {
  const count = unicodeCharCount(source)
  if (count <= PINE_MAX_SOURCE_CHARS) return null
  return t`Pine 脚本超过 ${PINE_MAX_SOURCE_CHARS} 字符上限（当前 ${count} 字符），请精简或拆分后再继续`
}

/** 将引擎资源上限类诊断码转为中文界面文案，其余诊断保留原消息。 */
export function pineDiagnosticMessage(item: Pick<PineDiagnostic, 'code' | 'message'>): string {
  switch (item.code) {
    case 'PINE8001':
      return t`Pine 脚本超过 ${PINE_MAX_SOURCE_CHARS} 字符上限，请精简或拆分后再运行`
    case 'PINE8002':
      return t`Pine 脚本超过 ${PINE_MAX_TOKENS} 个词法单元上限，请精简或拆分后再运行`
    case 'PINE8003':
      return t`Pine 脚本语法结构超过 ${PINE_MAX_AST_NODES} 节点上限，请精简或拆分后再运行`
    default:
      return item.message
  }
}
