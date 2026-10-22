// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readSession, writeSession } from './session-setting'

describe('面板记住的会话', () => {
  it('写进去再读出来；换了 Agent 不认', () => {
    const stored = writeSession({ wsId: 'w', sessionId: 's' }, 'openalice')
    expect(readSession(stored, 'openalice')).toEqual({ wsId: 'w', sessionId: 's' })
    expect(readSession(stored, 'sim')).toBeNull()
    expect(readSession(stored, null)).toBeNull()
  })

  it('读不出来的是没有会话', () => {
    expect(readSession('', 'sim')).toBeNull()
    expect(readSession('{坏', 'sim')).toBeNull()
    expect(readSession('{"agent":"sim"}', 'sim')).toBeNull()
  })
})
