// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vite-plus/test'
import { BOOTSTRAP_META } from '../protocol'
import { buildCsp, buildSrcdoc, inlineScript, newNonce, tokensCss } from './srcdoc'

describe('buildCsp', () => {
  it('默认什么都不放行，脚本只认这一次的 nonce，没有 self、blob、unsafe-eval', () => {
    const csp = buildCsp([], 'abc')
    expect(csp).toContain(`default-src 'none'`)
    expect(csp).toContain(`script-src 'nonce-abc'`)
    expect(csp).not.toMatch(/'self'|blob:.*script|unsafe-eval/)
    // 没声明联网域名就没有 connect-src，回落到 default-src 'none'。
    expect(csp).not.toContain('connect-src')
  })

  it('connect-src 只放清单声明的域名（https）', () => {
    expect(buildCsp(['api.example.com', 'data.example.org'], 'n')).toContain(
      'connect-src https://api.example.com https://data.example.org',
    )
  })

  it('域名里塞指令分隔符、空格、通配、端口都拒', () => {
    for (const bad of [
      'a.com; script-src *',
      'a.com b.com',
      '*.example.com',
      'example.com:8443',
      'localhost',
      "a.com'",
    ]) {
      expect(() => buildCsp([bad], 'n')).toThrow()
    }
  })
})

describe('buildSrcdoc', () => {
  const base = { network: [], nonce: 'N0nce', bootstrap: { hostOrigin: 'http://h.test', channel: 'c' }, tokens: {} }

  it('CSP 的 meta 在脚本之前，脚本带 nonce，启动信息在 meta 里', () => {
    const html = buildSrcdoc({ ...base, code: 'window.x = 1' })
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'))
    expect(html).toContain(`<script nonce="N0nce">window.x = 1</script>`)
    expect(html).toContain(`name="${BOOTSTRAP_META}"`)
    expect(html).toContain('&quot;hostOrigin&quot;:&quot;http://h.test&quot;')
  })

  it('部件代码里的 </script> 不会提前结束标签', () => {
    const html = buildSrcdoc({ ...base, code: 'var s = "</script><img src=x>"' })
    expect(html.match(/<\/script>/gi)).toHaveLength(1)
    expect(inlineScript('a</SCRIPT>b<!--c')).toBe('a<\\/SCRIPT>b<\\!--c')
  })

  it('nonce 每次不同', () => {
    expect(newNonce()).not.toBe(newNonce())
  })
})

describe('tokensCss', () => {
  it('只写合规的 token，能跳出声明的值丢掉', () => {
    const css = tokensCss({
      '--bg-100': '#141311',
      '--evil': 'red;} body{display:none',
      'bad name': 'x',
      '--url': 'url(javascript:1)',
    })
    expect(css).toContain('--bg-100:#141311')
    expect(css).not.toContain('evil')
    expect(css).not.toContain('bad name')
    expect(css).not.toContain('}body')
  })
})
