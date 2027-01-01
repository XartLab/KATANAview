// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { checkPine } from '../../panels/kit/run-script'
import {
  PINE_MAX_AST_NODES,
  PINE_MAX_SOURCE_CHARS,
  PINE_MAX_TOKENS,
  pineDiagnosticMessage,
  pineSourceLimitError,
  unicodeCharCount,
} from './limits'
import { formatDiagnostic } from './study'

beforeAll(() => activateLocale('zh-CN'))

const diag = (code: string, message: string) => ({
  code,
  severity: 'error' as const,
  category: 'resource' as const,
  message,
  range: { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } },
})

describe('Pine 引擎上限前端对齐与中文诊断', () => {
  it('unicodeCharCount 按 Unicode 标量值计数（对齐 Rust chars().count()，代理对计作 1）', () => {
    expect(unicodeCharCount('abc')).toBe(3)
    expect(unicodeCharCount('中文😀🚀')).toBe(4)
    expect('中文😀🚀'.length).toBe(6)
    expect(pineSourceLimitError('😀'.repeat(PINE_MAX_SOURCE_CHARS))).toBeNull()
    expect(pineSourceLimitError('😀'.repeat(PINE_MAX_SOURCE_CHARS + 1))).toContain(String(PINE_MAX_SOURCE_CHARS))
  })

  it('超过 500000 字符上限返回中文错误，恰好 500000 字符放行', async () => {
    const exact = `indicator('ok')
//${'a'.repeat(PINE_MAX_SOURCE_CHARS - 18)}`
    expect(unicodeCharCount(exact)).toBe(PINE_MAX_SOURCE_CHARS)
    expect(pineSourceLimitError(exact)).toBeNull()
    const over = `${exact}b`
    const message = pineSourceLimitError(over)
    expect(message).toContain(String(PINE_MAX_SOURCE_CHARS))
    expect(message).toContain(String(PINE_MAX_SOURCE_CHARS + 1))
    const checked = await checkPine(over)
    expect(checked).toEqual({ ok: false, error: message })
  })

  it('PINE8001 / PINE8002 / PINE8003 转为中文文案，其余诊断保留原消息', () => {
    expect(pineDiagnosticMessage(diag('PINE8001', 'Source exceeds the 500000-character limit.'))).toContain(
      String(PINE_MAX_SOURCE_CHARS),
    )
    expect(pineDiagnosticMessage(diag('PINE8002', 'Token limit exceeded.'))).toContain(String(PINE_MAX_TOKENS))
    expect(pineDiagnosticMessage(diag('PINE8003', 'AST node limit exceeded.'))).toContain(String(PINE_MAX_AST_NODES))
    expect(pineDiagnosticMessage(diag('PINE8002', 'Token limit exceeded.'))).not.toMatch(/Token limit/i)
    expect(pineDiagnosticMessage(diag('PINE2001', 'unknown identifier'))).toBe('unknown identifier')
    expect(formatDiagnostic(diag('PINE8002', 'Token limit exceeded.'))).toBe(
      `第 1 行：Pine 脚本超过 ${PINE_MAX_TOKENS} 个词法单元上限，请精简或拆分后再运行`,
    )
  })
})
