// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vite-plus/test'
import { assetPath, buildCsp, buildWidgetPage, isRealmHost, newNonce, newRealmLabel, pagePath } from './page'

describe('buildCsp', () => {
  it('什么都不放行，只放带 nonce 的脚本；没声明联网就没有 connect-src', () => {
    const csp = buildCsp([], 'abc')
    expect(csp).toContain(`default-src 'none'`)
    expect(csp).toContain(`script-src 'nonce-abc'`)
    expect(csp).not.toContain('connect-src')
    expect(csp).not.toContain(`'self'`)
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toMatch(/script-src[^;]*blob:/)
  })
  it('声明的域名拼进 connect-src（只 https）', () => {
    expect(buildCsp(['api.example.com', 'b.example.org'], 'n')).toContain(
      'connect-src https://api.example.com https://b.example.org',
    )
  })
  it('域名里夹带指令分隔符的拒绝', () => {
    for (const host of ['a.com; script-src *', 'a.com b.com', '*.a.com', 'http://a.com', 'A.com', 'a.com:8080'])
      expect(() => buildCsp([host], 'n')).toThrow()
  })
})

describe('buildWidgetPage', () => {
  it('只有一个带 nonce 的外链脚本，没有内联脚本', () => {
    const html = buildWidgetPage({ nonce: 'N1', script: '/a/p/h/x.js' })
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(html).toContain('<script nonce="N1" src="/a/p/h/x.js"></script>')
  })
  it('脚本地址里的引号与尖括号转义，跳不出属性', () => {
    const html = buildWidgetPage({ nonce: 'n', script: '/a"><script>x</script>' })
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(html).not.toContain('"><script>')
  })
})

describe('newNonce 与 realm 子域', () => {
  it('nonce 每次不同', () => {
    expect(newNonce()).not.toBe(newNonce())
  })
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
    expect(assetPath('p', 'h', 'dist/a.js')).toBe('/a/p/h/dist/a.js')
  })
})
