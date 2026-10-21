// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { APP_ORIGIN } from './app-protocol.ts'
import { allowNavigation, decideWindowOpen } from './window-policy.ts'

describe('窗口的导航与新窗口策略', () => {
  it('同源的新窗口放行（工作区在新窗口打开）；https 链接交给系统浏览器；其余拒绝', () => {
    expect(decideWindowOpen('katana://app/index.html#/w/abc', APP_ORIGIN)).toBe('allow')
    expect(decideWindowOpen('https://example.com/docs', APP_ORIGIN)).toBe('external')
    for (const url of [
      'http://example.com',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'katana://other/',
      'chrome://gpu',
      'bad url',
    ])
      expect(decideWindowOpen(url, APP_ORIGIN), url).toBe('deny')
  })

  it('窗口自己只能留在界面的来源里', () => {
    expect(allowNavigation('katana://app/index.html#/w/2', APP_ORIGIN)).toBe(true)
    expect(allowNavigation('https://example.com', APP_ORIGIN)).toBe(false)
    expect(allowNavigation('http://127.0.0.1:43000/health', APP_ORIGIN)).toBe(false)
    expect(allowNavigation('file:///etc/passwd', APP_ORIGIN)).toBe(false)
  })
})
