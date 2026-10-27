// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AliceReport } from '../../connections/alice'
import { replySession, reportTitle } from './report-view'

// 报告格子（#662）：列表上的标题、「回复」回到哪个会话。

const REPORT: AliceReport = {
  id: 'e1',
  ts: 0,
  workspaceId: 'ws1',
  workspaceLabel: null,
  body: '',
  origin: { kind: 'interactive', sessionId: 's9', runId: null },
}

describe('报告格子', () => {
  it('标题是正文第一行非空的字，去掉标题与引用的前缀', () => {
    expect(reportTitle('\n\n## 夜盘复盘\n\n正文')).toBe('夜盘复盘')
    expect(reportTitle('> 先看这条\n正文')).toBe('先看这条')
    expect(reportTitle('  直接写的第一行  \n第二行')).toBe('直接写的第一行')
    expect(reportTitle('\n   \n')).toBe('')
  })

  it('带交互会话的回到它所在工作区里的那个会话；只有 runId 的、手动推送的没有「回复」', () => {
    expect(replySession(REPORT)).toEqual({ wsId: 'ws1', sessionId: 's9' })
    expect(replySession({ ...REPORT, origin: { kind: 'headless', sessionId: null, runId: 'run-1' } })).toBeNull()
    expect(replySession({ ...REPORT, origin: null })).toBeNull()
  })
})
