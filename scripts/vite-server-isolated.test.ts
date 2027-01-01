// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 测试里起的 Vite 开发服务器，关掉以后模块图仍留在内存里。共用 worker 里一个个攒下来，单进程堆涨过 2 GB（#3695）。
// 起服务器的测试文件要在 isolated 项目里（vite.config.ts 的 ISOLATED），跑完随进程回收。

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const VITE_CONFIG = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8')
// 静态导入 createServer（可带别名、同一行别的导入），或动态 import('vite')。node:http 的 createServer 不算。
const STARTS_VITE =
  /import\s*\{[^}]*\bcreateServer\b[^}]*\}\s*from\s*['"]vite(-plus)?['"]|import\(\s*['"]vite(-plus)?['"]\s*\)/

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path)
    return /\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

/** ISOLATED 里写了这个文件，或写了它所在的目录。 */
function isolated(file: string): boolean {
  if (VITE_CONFIG.includes(`'${file}'`)) return true
  const parts = file.split('/')
  return parts.some((_, i) => i > 0 && VITE_CONFIG.includes(`'${parts.slice(0, i).join('/')}'`))
}

describe('起 Vite 服务器的单测单独跑', () => {
  it('都在 isolated 项目里', () => {
    const offenders = ['src', 'packages', 'scripts']
      .flatMap((dir) => walk(join(ROOT, dir)))
      // 本文件下面的样例字符串也会匹配上
      .filter((path) => path !== fileURLToPath(import.meta.url))
      .filter((path) => STARTS_VITE.test(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path).split('\\').join('/'))
      .filter((file) => !isolated(file))
    expect(offenders).toEqual([])
  })

  it('认得出两种写法，不认 node:http 的', () => {
    expect(STARTS_VITE.test("import { createServer, type ViteDevServer } from 'vite'")).toBe(true)
    expect(STARTS_VITE.test("const { createServer } = await import('vite')")).toBe(true)
    expect(STARTS_VITE.test("import { createServer } from 'node:http'")).toBe(false)
  })
})
