// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { decodeAgentReplyLanguage, resolveAgentReplyLanguage } from './agent-language'

describe('Agent 回复语言', () => {
  it('存档里认得的值照用，别的回默认（跟随界面）', () => {
    expect(decodeAgentReplyLanguage('en')).toBe('en')
    expect(decodeAgentReplyLanguage('zh-CN')).toBe('zh-CN')
    expect(decodeAgentReplyLanguage('fr')).toBe('follow')
    expect(decodeAgentReplyLanguage(undefined)).toBe('follow')
  })

  it('跟随界面取当前界面语言（含用户加的语言），固定了就是固定的那种', () => {
    expect(resolveAgentReplyLanguage('follow', 'en')).toBe('en')
    expect(resolveAgentReplyLanguage('follow', 'ja')).toBe('ja')
    expect(resolveAgentReplyLanguage('zh-CN', 'en')).toBe('zh-CN')
  })
})
