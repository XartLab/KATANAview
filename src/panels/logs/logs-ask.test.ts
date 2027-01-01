// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { LogEntry } from '../../logging/log'
import { logAskText } from './logs-ask'

// 日志面板「问 Agent」的摘要文字（#786）：级别、来源、时间（到毫秒、带时区）、正文原样。

const entry = (patch: Partial<LogEntry> = {}): LogEntry => ({
  id: 1,
  at: Date.parse('2026-10-24T01:47:12.123Z'),
  level: 'warn',
  source: 'connections.agent',
  message: '连不上 OpenAlice：connection refused',
  ...patch,
})

beforeAll(() => activateLocale('zh-CN'))
afterAll(() => activateLocale('zh-CN'))

describe('日志摘要', () => {
  it('级别、来源、毫秒时间带时区，正文另起一行', () => {
    expect(logAskText(entry(), 'Asia/Shanghai')).toBe(
      ['[日志 #1] 警告 · Agent 连接 · 2026-10-24 09:47:12.123（UTC+8）', '连不上 OpenAlice：connection refused'].join(
        '\n',
      ),
    )
  })

  it('正文原样（多行、很长也不截）；正文是空的写「无」', () => {
    const long = `第一行\n${'很长'.repeat(500)}`
    expect(
      logAskText(entry({ message: long }), 'utc')!
        .split('\n')
        .slice(1)
        .join('\n'),
    ).toBe(long)
    expect(logAskText(entry({ message: '' }), 'utc')!.endsWith('\n无')).toBe(true)
  })

  it('不认识的来源写它的 id；没选中是 null', () => {
    expect(logAskText(entry({ source: 'x.y' }), 'utc')).toContain('· x.y ·')
    expect(logAskText(null, 'utc')).toBeNull()
  })
})
