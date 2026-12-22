// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 画图 Worker（paint-worker.ts）与成交流 Worker（flow-worker.ts）跑在没有语言的线程里：Lingui 的 t、i18n._ 与 textOf 调用时会抛错。
// 所以从两个入口顺着运行时的 import（import type 不算，编译后没有）走完整个依赖图，图里任何模块都不许调翻译函数。
// 字要在主线程渲染时取：模块里只留描述符（msg）、原文与数据。来由：#1536 复审，DOM 与磁带面板在 Worker 里拿不到数据源。
// 扫的是代码（去掉注释与字符串），所以写在注释里的 t`…` 不算。

/**
 * 线上来的消息描述符（#1558）在 translate-message.ts 里翻：没激活语言的线程（这两个 Worker）先看 i18n.locale，
 * 没有就回描述符里的中文源文，不调 i18n._。它会进 Worker 的图（数据源、画图协议经它把服务给的文字变成字符串），按这个守卫豁免。
 */
const GUARDED = new Set(['i18n/translate-message.ts'])
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const ENTRIES = ['paint-worker.ts', 'flow-worker.ts'].map((name) => join(SRC, name))
/** 路径统一成正斜杠再比：Windows 上 join / relative 出来的是反斜杠。 */
const slash = (path: string) => path.replaceAll('\\', '/')

/** 翻译调用：宏 t`…` / t(…)、运行时 i18n._(…)、文字的 textOf(…)。msg 只造描述符，不算。 */
const TRANSLATE_CALL = /(?<![\w.$])(t\s*`|t\s*\(|textOf\s*\()|\bi18n\._\s*\(/

/** 去掉注释（字符串留着：t`…` 的标签就在字符串前面）。 */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** 运行时的相对 import（不含 import type、不含 export type）。 */
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const specs = [
    ...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+'([^']+)'/gm),
    ...text.matchAll(/^import\s+'([^']+)'/gm),
    ...text.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g),
  ].map((m) => m[1]!)
  const out: string[] = []
  for (const spec of specs) {
    if (!spec.startsWith('.')) continue
    const base = join(dirname(file), spec)
    const found = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((candidate) => existsSync(candidate))
    if (found) out.push(found)
  }
  return out
}

/** 从入口出发的整个运行时依赖图（绝对路径）。 */
function graphFrom(entries: string[]): Set<string> {
  const seen = new Set<string>()
  const queue = [...entries]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    queue.push(...runtimeImports(file))
  }
  return seen
}

describe('画图 Worker 与成交流 Worker 的依赖图里没有翻译调用', () => {
  const graph = graphFrom(ENTRIES)

  it('扫到了真的模块（不是空扫）：两个入口，且图里有数据源与服务链路', () => {
    expect(ENTRIES.every((entry) => graph.has(entry))).toBe(true)
    expect(graph.size).toBeGreaterThan(40)
    expect([...graph].some((file) => slash(file).endsWith('connections/sources/service-sources.ts'))).toBe(true)
    expect([...graph].some((file) => slash(file).endsWith('connections/service/service-link.ts'))).toBe(true)
  })

  it('图里没有模块调用 t、i18n._ 或 textOf', () => {
    const calls = [...graph]
      .filter((file) => TRANSLATE_CALL.test(code(readFileSync(file, 'utf8'))))
      .map((file) => slash(relative(SRC, file)))
      .filter((file) => !GUARDED.has(file))
    expect(calls).toEqual([])
  })

  it('豁免的模块在调 i18n._ 之前先看有没有激活语言', () => {
    for (const file of GUARDED)
      expect(code(readFileSync(join(SRC, file), 'utf8'))).toMatch(/if \(!i18n\.locale\) return/)
  })
})
