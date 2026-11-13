// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// Playwright 在 Node 里直接加载 spec 和它 import 的源码，不经过 Lingui 的宏转换（宏只能在编译时展开），
// 加载到 `@lingui/core/macro` 就报 Cannot find package 'babel-plugin-macros'，整次运行在加载阶段失败（#1333）。
// 所以 e2e 下每份 spec 在 Node 里能 import 到的源码都不许 import 宏。浏览器里跑的页面（e2e/harness/）经 Vite 编译，不在此列。
// 只追相对路径，跳过 `import type`；`export … from` 也算引入。
const ROOT = join(import.meta.dirname, '..')
const MACRO = /^@lingui\/(core|react)\/macro$/

function specs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts'))
    .map((entry) => join(dir, entry.name))
}

const importsOf = (text: string) =>
  [...text.matchAll(/(?:^|\n)[ \t]*(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g)]
    .filter((match) => !match[1])
    .map((match) => match[2])

function resolveSource(from: string, spec: string, exists: (path: string) => boolean): string | undefined {
  const base = resolve(dirname(from), spec)
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find(
    (path) => /\.tsx?$/.test(path) && exists(path),
  )
}

/** 从各 spec 出发广度优先追引入，返回每个用了宏的文件的完整引入链。 */
function macroChains(
  roots: readonly string[],
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
  exists: (path: string) => boolean = existsSync,
) {
  const parent = new Map<string, string | null>(roots.map((root) => [root, null]))
  const queue = [...roots]
  const chains: string[] = []
  const name = (path: string) => relative(ROOT, path).replaceAll('\\', '/')
  for (let file = queue.shift(); file; file = queue.shift()) {
    for (const spec of importsOf(read(file))) {
      if (MACRO.test(spec)) {
        const chain = [spec]
        for (let at: string | null | undefined = file; at; at = parent.get(at)) chain.unshift(name(at))
        chains.push(chain.join(' -> '))
      } else if (spec.startsWith('.')) {
        const target = resolveSource(file, spec, exists)
        if (target && !parent.has(target)) {
          parent.set(target, file)
          queue.push(target)
        }
      }
    }
  }
  return chains
}

describe('浏览器测试在 Node 里加载的源码不带 Lingui 宏', () => {
  it('spec 能 import 到的源码都没有 @lingui/*/macro，出错时报出完整的引入链', () => {
    expect(macroChains(specs(join(ROOT, 'e2e')))).toEqual([])
  })

  it('检查本身有效：宏在引入链深处时能报出整条链，import type 不算', () => {
    const files: Record<string, string> = {
      '/r/a.spec.ts': "import { x } from './b'\nimport type { T } from './c'",
      '/r/b.ts': "export * from './d'",
      '/r/c.ts': "import { t } from '@lingui/core/macro'",
      '/r/d.ts': "import { t } from '@lingui/core/macro'",
    }
    // macroChains 用 path.resolve 拼路径：Windows 上 '/r/b' 会变成 'D:\r\b'，查假文件表前去掉盘符、统一成正斜杠。
    const key = (path: string) => path.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '')
    const chains = macroChains(
      ['/r/a.spec.ts'],
      (path) => files[key(path)] ?? '',
      (path) => key(path) in files,
    )
    expect(chains).toHaveLength(1)
    expect(chains[0]).toMatch(/a\.spec\.ts -> .*b\.ts -> .*d\.ts -> @lingui\/core\/macro$/)
  })
})
