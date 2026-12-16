// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 看板的「网页」格（#2746，决策记录 0040 的 2026-12-06 修订）对内容安全策略的两条要求，写成检查，不靠审查时想起来：
// 1. 应用自己的 CSP 要给网页格留 https：页面（index.html 的 meta）、网页版（本机服务托管界面，site.ts）、桌面壳（main.ts）
//    三处现在都没有 CSP，frame-src 不设就是全放，所以这次不用放宽什么；以后谁加了 CSP，frame-src（没写 frame-src 时管它的
//    child-src、default-src）里要有 https:，否则网页格整格是空的。加 CSP 是另一件事，要连部件页（本机服务的 w-*.localhost）一起想。
// 2. 不绕对方的拒嵌：对方用 X-Frame-Options 或 CSP 的 frame-ancestors 不许嵌，就不许嵌；桌面壳不改写响应头
//    （Electron 的 session.webRequest.onHeadersReceived 能把这两个头删掉，那就是绕）。

const REPO = fileURLToPath(new URL('../', import.meta.url))
const read = (path: string) => readFileSync(`${REPO}${path}`, 'utf8')

const CSP_SITES = ['index.html', 'packages/service/src/site.ts', 'packages/desktop/src/main.ts']

/** 一段文字里写到的 CSP 指令（只认 "指令名 值…;" 的写法）：名 → 值。 */
function directives(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of text.matchAll(/\b(frame-src|child-src|default-src)\s+([^;"'`]*)/g))
    if (!found.has(match[1])) found.set(match[1], match[2])
  return found
}

describe('网页格与内容安全策略（#2746）', () => {
  it('写了 CSP 的地方，管框架的那条指令要收 https:', () => {
    for (const path of CSP_SITES) {
      const text = read(path)
      if (!/content-security-policy/i.test(text)) continue
      const found = directives(text)
      const governing = found.get('frame-src') ?? found.get('child-src') ?? found.get('default-src')
      // 写了 CSP 却没有任何管框架的指令：框架不受限，网页格照样能嵌。
      if (governing === undefined) continue
      expect(governing.split(/\s+/), `${path} 的 CSP 没给网页格留 https:`).toContain('https:')
    }
  })

  it('桌面壳不改写响应头：不删对方的 X-Frame-Options 与 frame-ancestors', () => {
    const shell = read('packages/desktop/src/main.ts')
    expect(shell).not.toMatch(/onHeadersReceived/)
    expect(shell).not.toMatch(/x-frame-options/i)
  })

  it('指令解析：认得 frame-src，退到 default-src', () => {
    expect(directives(`<meta content="default-src 'self'; frame-src https: 'self'">`).get('frame-src')).toBe('https: ')
    expect(directives(`default-src https:;`).get('default-src')).toBe('https:')
  })
})
