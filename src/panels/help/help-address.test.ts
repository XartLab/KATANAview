// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { helpAddress, parseHelpAddress } from './help-address'

describe('帮助地址 help:<文档>#<锚点>', () => {
  it('文档、锚点都能带；文档为空是目录页；锚点可省', () => {
    expect(parseHelpAddress('help:getting-started#主菜单')).toEqual({ doc: 'getting-started', anchor: '主菜单' })
    expect(parseHelpAddress('help:screener')).toEqual({ doc: 'screener', anchor: '' })
    expect(parseHelpAddress('help:')).toEqual({ doc: '', anchor: '' })
    expect(parseHelpAddress('help:#a')).toEqual({ doc: '', anchor: 'a' })
  })

  it('不是帮助地址、文档名不合规的不认', () => {
    expect(parseHelpAddress('https://github.com/x')).toBeNull()
    expect(parseHelpAddress('getting-started')).toBeNull()
    expect(parseHelpAddress('help:../secret')).toBeNull()
    expect(parseHelpAddress('help:Getting.md')).toBeNull()
  })

  it('写出来再读回来是同一个', () => {
    for (const target of [
      { doc: 'getting-started', anchor: '主菜单' },
      { doc: 'screener', anchor: '' },
      { doc: '', anchor: '' },
    ])
      expect(parseHelpAddress(helpAddress(target))).toEqual(target)
  })
})
