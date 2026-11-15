// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vite-plus/test'
import { buildCsp, buildWidgetPage, inlineScript, isRealmHost, LOCKDOWN_SCRIPT, newRealmLabel, pagePath } from './page'

const sha = (text: string) => createHash('sha256').update(text).digest('base64')

describe('buildCsp', () => {
  it('什么都不放行，只放脚本哈希；没声明联网就没有 connect-src', () => {
    const csp = buildCsp([], ['AAA'])
    expect(csp).toContain(`default-src 'none'`)
    expect(csp).toContain(`script-src 'sha256-AAA'`)
    expect(csp).toContain(`frame-src 'none'`)
    expect(csp).toContain(`child-src 'none'`)
    expect(csp).toContain(`worker-src 'none'`)
    expect(csp).not.toContain('connect-src')
    expect(csp).not.toContain('nonce')
    expect(csp).not.toContain(`'self'`)
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toMatch(/script-src[^;]*blob:/)
  })
  it('声明的域名拼进 connect-src（只 https）', () => {
    expect(buildCsp(['api.example.com', 'b.example.org'], ['h'])).toContain(
      'connect-src https://api.example.com https://b.example.org',
    )
  })
  it('域名里夹带指令分隔符的拒绝；没有脚本哈希也拒绝', () => {
    for (const host of ['a.com; script-src *', 'a.com b.com', '*.a.com', 'http://a.com', 'A.com', 'a.com:8080'])
      expect(() => buildCsp([host], ['h'])).toThrow()
    expect(() => buildCsp([], [])).toThrow()
  })
})

describe('buildWidgetPage', () => {
  it('两段内联脚本（锁定脚本、入口），没有外链脚本、没有 nonce', () => {
    const html = buildWidgetPage('main()')
    expect(html.match(/<script/g)).toHaveLength(2)
    expect(html).not.toMatch(/<script[^>]*\ssrc=/)
    expect(html).not.toContain('nonce')
    expect(html).toContain(`<script>${LOCKDOWN_SCRIPT}</script>\n<script>main()</script>`)
  })
  it('入口里的 </script 与 <!-- 改写掉，提前结束不了标签；哈希按改写后的文本算', () => {
    const code = 'a="</script><script>evil()</script>";b="<!--"'
    const inline = inlineScript(code)
    expect(inline).not.toMatch(/<\/script/i)
    expect(inline).not.toContain('<!--')
    const html = buildWidgetPage(inline)
    // 结束标签只有页面自己的两个（入口里的 <script> 字样在字符串里，不是标签）。
    expect(html.match(/<\/script>/g)).toHaveLength(2)
    expect(html).toContain(inline)
    expect(sha(inline)).not.toBe(sha(code))
  })
  it('锁定脚本把 WebRTC 构造器都换成不可改的 undefined', () => {
    const sandboxWindow: Record<string, unknown> = {}
    sandboxWindow.window = sandboxWindow
    runInContext(LOCKDOWN_SCRIPT, createContext(sandboxWindow))
    for (const name of ['RTCPeerConnection', 'RTCDataChannel', 'webkitRTCPeerConnection'])
      expect(Object.getOwnPropertyDescriptor(sandboxWindow, name)).toMatchObject({
        value: undefined,
        writable: false,
        configurable: false,
      })
  })
})

describe('realm 子域', () => {
  it('只认 w-<16 位十六进制>.localhost:<端口>', () => {
    const label = newRealmLabel()
    expect(isRealmHost(`${label}.localhost:7731`, 7731)).toBe(true)
    for (const host of [
      `${label}.localhost:7732`,
      `${label}.localhost`,
      'localhost:7731',
      '127.0.0.1:7731',
      `x${label}.localhost:7731`,
      'w-XYZ.localhost:7731',
      `${label}.evil.com:7731`,
      `a.${label}.localhost:7731`,
      undefined,
    ])
      expect(isRealmHost(host, 7731), String(host)).toBe(false)
  })
  it('路径里带哈希', () => {
    expect(pagePath('p', 'w', 'h')).toBe('/p/p/w/h')
  })
})
